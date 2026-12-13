// 앱 전체(포그라운드 화면, 백그라운드 태스크)가 함께 쓰는 MQTT 연결.
// JS 런타임마다 연결은 하나만 만든다.
//
// 사용법:
//   import mqttClient from './mqttClient';
//   mqttClient.start();                          // 설정을 읽어 연결 (여러 번 불러도 됨)
//   const off = mqttClient.setFallHandler(fn);   // 낙상 알림이 유효할 때 fn 호출
//   const unsub = mqttClient.subscribe(state => ...); // 연결/감지기 상태 변화
//   await mqttClient.saveSettings({...});        // 설정 저장 후 다시 연결

import AsyncStorage from '@react-native-async-storage/async-storage';
import MQTT from 'sp-react-native-mqtt';
import notifee, {AndroidImportance} from '@notifee/react-native';

import {MQTT_CLIENT_ID_KEY, MQTT_SETTINGS_KEY} from './mqttConfig';
import {
  buildBrokerUri,
  buildTopics,
  createAlertDeduper,
  describeDetectorState,
  evaluateAlert,
  generateClientId,
  interpretStatus,
  isValidDeviceId,
  nextStatusNotification,
  normalizeSettings,
  parseStatus,
} from './mqttLogic';

const QOS = 1;
const KEEPALIVE_SEC = 30;
const FIRST_RETRY_MS = 5000;
const MAX_RETRY_MS = 120000;
const STATUS_CHECK_MS = 15000;
const STATUS_CHANNEL_ID = 'detector-status';
const STATUS_NOTIFICATION_ID = 'detector-status';

const nowSec = () => Date.now() / 1000;

let settings = null;
let clientId = null;
let client = null;
let generation = 0; // 설정이 바뀌어 새 클라이언트를 만들 때마다 증가
let topics = null;
let connected = false;
let everConnected = false;
let retryTimer = null;
let retryDelay = FIRST_RETRY_MS;
let statusTimer = null;
let lastStatus = null; // 마지막으로 받은 유효한 상태 메시지
let lastNotified = null;
let deduper = createAlertDeduper();
let fallHandler = null; // 화면(home)이 등록
let defaultFallHandler = null; // 백그라운드 태스크가 등록 (화면이 없을 때)
const listeners = new Set();
let queue = Promise.resolve(); // start/stop/saveSettings를 순서대로 실행

function serialize(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

export async function loadSettings() {
  try {
    const raw = await AsyncStorage.getItem(MQTT_SETTINGS_KEY);
    return normalizeSettings(raw ? JSON.parse(raw) : {});
  } catch (error) {
    console.log('mqtt settings load failed', error);
    return normalizeSettings({});
  }
}

// 설치마다 한 번 만들고 저장해 두는 고유 clientId
export async function getClientId() {
  if (clientId) {
    return clientId;
  }
  let stored = null;
  try {
    stored = await AsyncStorage.getItem(MQTT_CLIENT_ID_KEY);
  } catch (error) {
    console.log('mqtt clientId load failed', error);
  }
  if (stored) {
    clientId = stored;
  } else {
    clientId = generateClientId();
    try {
      await AsyncStorage.setItem(MQTT_CLIENT_ID_KEY, clientId);
    } catch (error) {
      console.log('mqtt clientId save failed', error);
    }
  }
  return clientId;
}

function currentDetector() {
  if (!settings || !isValidDeviceId(settings.deviceId)) {
    return {state: 'not-configured', reason: null};
  }
  return interpretStatus(lastStatus, nowSec(), connected);
}

export function getState() {
  return {
    configured: !!settings && isValidDeviceId(settings.deviceId),
    connected,
    deviceId: settings ? settings.deviceId : '',
    detector: currentDetector(),
  };
}

function emit() {
  const state = getState();
  listeners.forEach(listener => {
    try {
      listener(state);
    } catch (error) {
      console.log('mqtt listener error', error);
    }
  });
  maybeNotifyStatus(state.detector.state, state.detector.reason);
}

export function subscribe(listener) {
  listeners.add(listener);
  listener(getState());
  return () => listeners.delete(listener);
}

async function maybeNotifyStatus(state, reason) {
  const result = nextStatusNotification(lastNotified, state);
  lastNotified = result.lastNotified;
  if (!result.notify) {
    return;
  }
  try {
    const channelId = await notifee.createChannel({
      id: STATUS_CHANNEL_ID,
      name: '감지기 상태 알림',
      importance: AndroidImportance.DEFAULT,
    });
    const text = describeDetectorState(state, reason);
    await notifee.displayNotification({
      id: STATUS_NOTIFICATION_ID, // 같은 id로 덮어써서 쌓이지 않게 한다
      title:
        result.notify === 'down'
          ? `낙상 감지기: ${text.title}`
          : '낙상 감지기가 다시 작동해요',
      body:
        result.notify === 'down'
          ? `${text.detail}. 감지기 전원과 네트워크를 확인해주세요.`
          : text.detail,
      android: {
        channelId,
        importance: AndroidImportance.DEFAULT,
        pressAction: {id: 'default'},
      },
    });
  } catch (error) {
    console.log('status notification failed', error);
  }
}

// 낙상 알림이 유효할 때 부를 함수를 등록한다. 해제 함수를 돌려준다.
export function setFallHandler(handler) {
  fallHandler = handler;
  return () => {
    if (fallHandler === handler) {
      fallHandler = null;
    }
  };
}

// 화면이 등록한 핸들러가 없을 때 쓸 기본 핸들러 (백그라운드 태스크용)
export function setDefaultFallHandler(handler) {
  defaultFallHandler = handler;
}

function handleMessage(msg) {
  if (!msg || !topics) {
    return;
  }
  if (msg.topic === topics.alert) {
    const result = evaluateAlert(
      msg.data,
      settings.deviceId,
      nowSec(),
      deduper,
    );
    if (!result.trigger) {
      console.log('mqtt alert ignored:', result.reason);
      return;
    }
    console.log('mqtt fall alert', result.ts);
    const handler = fallHandler || defaultFallHandler;
    if (handler) {
      Promise.resolve()
        .then(() => handler(result))
        .catch(error => console.log('fall handler error', error));
    } else {
      console.log('mqtt fall alert: no handler registered');
    }
  } else if (msg.topic === topics.status) {
    const result = parseStatus(msg.data, settings.deviceId);
    if (!result.ok) {
      console.log('mqtt status ignored:', result.reason);
      return;
    }
    // 순서가 뒤바뀌어 도착한 예전 상태는 무시
    if (!lastStatus || result.status.ts >= lastStatus.ts) {
      lastStatus = result.status;
      emit();
    }
  }
}

function clearRetry() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

// 첫 연결에 실패하면 직접 다시 시도한다. 한 번 연결된 뒤에는
// automaticReconnect(Paho, Android)가 다시 연결한다.
function scheduleRetry(gen) {
  if (retryTimer || everConnected) {
    return;
  }
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (gen !== generation || !client || connected) {
      return;
    }
    console.log('mqtt retry connect');
    client.connect();
  }, delay);
}

function teardown() {
  generation += 1;
  clearRetry();
  const old = client;
  const oldTopics = topics;
  client = null;
  topics = null;
  connected = false;
  everConnected = false;
  lastStatus = null;
  lastNotified = null;
  deduper = createAlertDeduper();
  if (old) {
    try {
      // clean session이 아니므로 예전 구독이 브로커에 남지 않게 해제한다
      if (oldTopics) {
        old.unsubscribe(oldTopics.alert);
        old.unsubscribe(oldTopics.status);
      }
      old.disconnect();
    } catch (error) {
      console.log('mqtt disconnect error', error);
    }
    MQTT.removeClient(old);
  }
}

function sameSettings(a, b) {
  return !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
}

async function startInternal(nextSettings) {
  const loaded = nextSettings || (await loadSettings());
  if (client && sameSettings(loaded, settings)) {
    return; // 이미 같은 설정으로 연결 중
  }
  teardown();
  settings = loaded;

  if (!statusTimer) {
    // 하트비트가 끊긴 것(90초)을 알아차리려면 메시지가 없어도 주기적으로 다시 계산해야 한다
    statusTimer = setInterval(emit, STATUS_CHECK_MS);
  }

  if (!isValidDeviceId(settings.deviceId)) {
    console.log('mqtt: device ID not configured, not connecting');
    emit();
    return;
  }

  const gen = generation;
  const id = await getClientId();
  const auth = settings.username.length > 0 || settings.password.length > 0;
  const options = {
    uri: buildBrokerUri(settings),
    host: settings.host,
    port: settings.port,
    tls: settings.tls,
    clientId: id,
    keepalive: KEEPALIVE_SEC,
    // 잠깐 끊겼을 때 QoS 1 알림을 브로커가 보관했다가 전달하도록 persistent session 사용.
    // 너무 늦게 도착한 알림은 evaluateAlert가 버린다.
    clean: false,
    auth,
    user: settings.username,
    pass: settings.password,
    automaticReconnect: true,
  };
  topics = buildTopics(settings.topicPrefix, settings.deviceId);
  retryDelay = FIRST_RETRY_MS;

  let created;
  try {
    created = await MQTT.createClient(options);
  } catch (error) {
    console.log('mqtt createClient failed', error);
    emit();
    return;
  }
  if (gen !== generation) {
    // 만드는 사이에 설정이 바뀜
    MQTT.removeClient(created);
    return;
  }
  client = created;
  const myTopics = topics;

  created.on('connect', () => {
    if (gen !== generation) {
      return;
    }
    console.log('mqtt connected');
    connected = true;
    everConnected = true;
    retryDelay = FIRST_RETRY_MS;
    clearRetry();
    created.subscribe(myTopics.alert, QOS);
    created.subscribe(myTopics.status, QOS);
    emit();
  });

  created.on('message', msg => {
    if (gen === generation) {
      handleMessage(msg);
    }
  });

  const onDown = label => msg => {
    if (gen !== generation) {
      return;
    }
    console.log(label, msg);
    created
      .isConnected()
      .then(isUp => {
        if (gen !== generation) {
          return;
        }
        connected = !!isUp;
        emit();
        if (!isUp) {
          scheduleRetry(gen);
        }
      })
      .catch(() => {
        connected = false;
        emit();
        scheduleRetry(gen);
      });
  };
  created.on('error', onDown('mqtt.event.error'));
  created.on('closed', onDown('mqtt.event.closed'));

  emit();
  created.connect();
}

// 저장된 설정으로 연결한다. 이미 같은 설정으로 연결되어 있으면 아무것도 하지 않는다.
export function start() {
  return serialize(() => startInternal(null));
}

export function stop() {
  return serialize(async () => {
    teardown();
    if (statusTimer) {
      clearInterval(statusTimer);
      statusTimer = null;
    }
    emit();
  });
}

// 설정을 저장하고 새 설정으로 다시 연결한다.
export function saveSettings(partial) {
  return serialize(async () => {
    const current = await loadSettings();
    const next = normalizeSettings({...current, ...partial});
    await AsyncStorage.setItem(MQTT_SETTINGS_KEY, JSON.stringify(next));
    await startInternal(next);
    return next;
  });
}

// 연결될 때까지 기다린다 (연결 화면용). 시간 안에 연결되면 true.
export function waitForConnection(timeoutMs) {
  return new Promise(resolve => {
    let done = false;
    let unsub = () => {};
    const finish = value => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      unsub();
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    unsub = subscribe(state => {
      if (state.connected) {
        finish(true);
      }
    });
    if (done) {
      unsub();
    }
  });
}

export default {
  start,
  stop,
  saveSettings,
  loadSettings,
  getClientId,
  getState,
  subscribe,
  setFallHandler,
  setDefaultFallHandler,
  waitForConnection,
};
