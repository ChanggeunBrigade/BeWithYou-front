// 낙상 알림/감지기 상태 MQTT 메시지를 해석하는 순수 함수 모음.
// React Native나 네이티브 모듈에 의존하지 않으므로 Jest로 바로 테스트할 수 있다.
//
// 계약:
//   토픽   {prefix}/{device_id}/alert, {prefix}/{device_id}/status
//   알림   {"v":1,"type":"fall","device":"<id>","ts":<epoch 초>}
//   상태   {"v":1,"device":"<id>","status":"online"|"degraded"|"offline",
//           "reason":<string|null>,"ts":<epoch 초>}

import {
  ALERT_MAX_AGE_SEC,
  DEFAULT_MQTT_SETTINGS,
  STATUS_MAX_AGE_SEC,
} from './mqttConfig';

const DEVICE_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
// sp-react-native-mqtt의 createClient가 uri에서 허용하는 호스트 문자
const HOST_PATTERN = /^[0-9a-zA-Z_.-]+$/;

export const DETECTOR_STATUSES = ['online', 'degraded', 'offline'];

export function isValidDeviceId(id) {
  return typeof id === 'string' && DEVICE_ID_PATTERN.test(id);
}

function asString(value, fallback) {
  return typeof value === 'string' ? value.trim() : fallback;
}

// 저장된 값(일부만 있거나 형식이 틀릴 수 있음)을 기본값과 합쳐 정규화한다.
export function normalizeSettings(stored) {
  const s = stored && typeof stored === 'object' ? stored : {};
  const d = DEFAULT_MQTT_SETTINGS;
  const port = parseInt(s.port, 10);
  return {
    host: asString(s.host, d.host) || d.host,
    port: Number.isInteger(port) ? port : d.port,
    tls: typeof s.tls === 'boolean' ? s.tls : d.tls,
    username: asString(s.username, d.username),
    // 비밀번호는 공백도 의미가 있을 수 있으므로 trim하지 않는다
    password: typeof s.password === 'string' ? s.password : d.password,
    deviceId: asString(s.deviceId, d.deviceId),
    topicPrefix:
      asString(s.topicPrefix, d.topicPrefix).replace(/^\/+|\/+$/g, '') ||
      d.topicPrefix,
  };
}

// 설정 화면 입력값 검증. errors는 필드 이름 → 한국어 오류 문구.
export function validateSettings(settings) {
  const errors = {};
  if (!isValidDeviceId(settings.deviceId)) {
    errors.deviceId = '영문, 숫자, - _ . 만 사용할 수 있어요';
  }
  if (!settings.host || !HOST_PATTERN.test(settings.host)) {
    errors.host = '올바른 서버 주소를 입력해주세요';
  }
  const port = Number(settings.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.port = '1~65535 사이의 숫자를 입력해주세요';
  }
  return {ok: Object.keys(errors).length === 0, errors};
}

export function buildTopics(prefix, deviceId) {
  const p = String(prefix || DEFAULT_MQTT_SETTINGS.topicPrefix).replace(
    /^\/+|\/+$/g,
    '',
  );
  return {
    alert: `${p}/${deviceId}/alert`,
    status: `${p}/${deviceId}/status`,
  };
}

export function buildBrokerUri({host, port, tls}) {
  return `${tls ? 'mqtts' : 'mqtt'}://${host}:${port}`;
}

// 설치마다 한 번 만들어 저장해 두는 clientId.
// MQTT 3.1.1이 모든 브로커에서 보장하는 23자 이내로 만든다 ('bwy-' + 16자).
export function generateClientId(random = Math.random, now = Date.now) {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  let suffix = '';
  for (let i = 0; i < 10; i++) {
    suffix += alphabet[Math.floor(random() * alphabet.length)];
  }
  const time = now().toString(36).slice(-6).padStart(6, '0');
  return `bwy-${time}${suffix}`;
}

function parseJsonObject(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value
      : null;
  } catch (e) {
    return null;
  }
}

function isEpochSeconds(ts) {
  return typeof ts === 'number' && Number.isFinite(ts) && ts > 0;
}

// 알림 메시지 형식 검사. 시간(신선도)은 보지 않는다.
export function parseAlert(raw, deviceId) {
  const msg = parseJsonObject(raw);
  if (!msg) {
    return {ok: false, reason: 'not-json'};
  }
  if (msg.type !== 'fall') {
    return {ok: false, reason: 'wrong-type'};
  }
  if (!deviceId || msg.device !== deviceId) {
    return {ok: false, reason: 'wrong-device'};
  }
  if (!isEpochSeconds(msg.ts)) {
    return {ok: false, reason: 'bad-ts'};
  }
  return {ok: true, ts: msg.ts};
}

// 이미 처리한 알림 ts를 기억해 같은 알림(QoS 1 재전송 등)을 한 번만 울리게 한다.
export function createAlertDeduper(maxAgeSec = ALERT_MAX_AGE_SEC) {
  const seen = new Map(); // ts -> 처리한 시각(초)
  return {
    // 처음 보는 ts면 기록하고 true, 이미 본 ts면 false
    markIfNew(ts, nowSec) {
      for (const [key, at] of seen) {
        if (nowSec - at > maxAgeSec * 2) {
          seen.delete(key);
        }
      }
      if (seen.has(ts)) {
        return false;
      }
      seen.set(ts, nowSec);
      return true;
    },
    size() {
      return seen.size;
    },
  };
}

// 알림 메시지를 받았을 때 사이렌을 울릴지 결정한다.
// 반환: {trigger: true, ts} 또는 {trigger: false, reason}
export function evaluateAlert(
  raw,
  deviceId,
  nowSec,
  deduper,
  maxAgeSec = ALERT_MAX_AGE_SEC,
) {
  const parsed = parseAlert(raw, deviceId);
  if (!parsed.ok) {
    return {trigger: false, reason: parsed.reason};
  }
  // 오래된 알림(장애 후 늦게 도착)은 버린다. 시계 오차로 미래 ts가 온 경우도
  // 같은 허용 범위 안에서만 받아들인다.
  if (Math.abs(nowSec - parsed.ts) > maxAgeSec) {
    return {trigger: false, reason: 'stale'};
  }
  if (deduper && !deduper.markIfNew(parsed.ts, nowSec)) {
    return {trigger: false, reason: 'duplicate'};
  }
  return {trigger: true, ts: parsed.ts};
}

export function parseStatus(raw, deviceId) {
  const msg = parseJsonObject(raw);
  if (!msg) {
    return {ok: false, reason: 'not-json'};
  }
  if (!deviceId || msg.device !== deviceId) {
    return {ok: false, reason: 'wrong-device'};
  }
  if (!DETECTOR_STATUSES.includes(msg.status)) {
    return {ok: false, reason: 'bad-status'};
  }
  if (!isEpochSeconds(msg.ts)) {
    return {ok: false, reason: 'bad-ts'};
  }
  return {
    ok: true,
    status: {
      status: msg.status,
      reason: typeof msg.reason === 'string' ? msg.reason : null,
      ts: msg.ts,
    },
  };
}

// 화면/알림에 쓸 감지기 상태.
//   'disconnected' 앱이 브로커에 연결되어 있지 않음 (감지기 상태를 알 수 없음)
//   'unknown'      연결은 됐지만 아직 상태 메시지를 받지 못함
//   'stale'        마지막 상태가 STATUS_MAX_AGE_SEC보다 오래됨 → 꺼진 것으로 간주
//   'online' | 'degraded' | 'offline'  감지기가 보낸 상태
export function interpretStatus(
  status,
  nowSec,
  brokerConnected,
  maxAgeSec = STATUS_MAX_AGE_SEC,
) {
  if (!brokerConnected) {
    return {state: 'disconnected', reason: null};
  }
  if (!status) {
    return {state: 'unknown', reason: null};
  }
  if (nowSec - status.ts > maxAgeSec) {
    return {state: 'stale', reason: null};
  }
  return {state: status.status, reason: status.reason};
}

// 알림을 보낼 때 같은 것으로 보는 상태 묶음. null이면 알림 판단에 쓰지 않는 상태.
function notifyCategory(state) {
  switch (state) {
    case 'online':
      return 'online';
    case 'degraded':
      return 'degraded';
    case 'offline':
    case 'stale':
      return 'offline';
    default:
      // 'unknown', 'disconnected'는 감지기 상태가 아니라 앱 쪽 사정이므로 무시
      return null;
  }
}

// 상태가 바뀌었을 때만 알림을 보내도록 판단한다 (하트비트마다 보내지 않음).
// lastNotified: 마지막으로 반영한 묶음('online'|'degraded'|'offline'|null)
// 반환: {notify: 'down'|'recovered'|null, lastNotified}
export function nextStatusNotification(lastNotified, state) {
  const category = notifyCategory(state);
  if (category === null || category === lastNotified) {
    return {notify: null, lastNotified};
  }
  if (category === 'online') {
    // 처음 확인한 상태가 정상이면 알리지 않고, 장애에서 회복한 경우에만 알린다
    return {
      notify: lastNotified === null ? null : 'recovered',
      lastNotified: category,
    };
  }
  return {notify: 'down', lastNotified: category};
}

// 화면에 보여줄 한국어 문구
export function describeDetectorState(state, reason) {
  switch (state) {
    case 'online':
      return {title: '정상 작동 중', detail: '낙상을 감지하고 있어요'};
    case 'degraded':
      return {
        title: '일부 기능 이상',
        detail: reason ? `감지가 불안정해요 (${reason})` : '감지가 불안정해요',
      };
    case 'offline':
      return {
        title: '감지기 꺼짐',
        detail: reason
          ? `낙상 감지가 중단됐어요 (${reason})`
          : '낙상 감지가 중단됐어요',
      };
    case 'stale':
      return {title: '응답 없음', detail: '감지기 신호가 끊겼어요'};
    case 'unknown':
      return {title: '확인 중', detail: '감지기 상태를 확인하고 있어요'};
    case 'not-configured':
      return {title: '기기 미등록', detail: '눌러서 감지기 ID를 설정해주세요'};
    case 'disconnected':
    default:
      return {title: '서버 연결 끊김', detail: '알림 서버에 연결하고 있어요'};
  }
}
