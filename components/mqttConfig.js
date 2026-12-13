// 낙상 감지기(라즈베리파이)와 통신하는 MQTT 브로커의 기본 설정.
// 사용자는 환경설정 > 감지기 연결 설정 화면에서 이 값들을 바꿀 수 있고,
// 바꾼 값은 AsyncStorage의 MQTT_SETTINGS_KEY에 저장된다 (기본값 위에 덮어씀).
export const DEFAULT_MQTT_SETTINGS = {
  host: 'osm-oracle.kro.kr',
  port: 7001,
  // 주의: sp-react-native-mqtt의 Android TLS 구현은 서버 인증서를 검증하지 않는다.
  // 도청은 막지만 중간자 공격은 막지 못한다.
  tls: false,
  username: 'chang',
  password: '',
  // 감지기의 DEVICE_ID (백엔드 .env의 DEVICE_ID, 기본값은 라즈베리파이 호스트 이름).
  // 비어 있으면 어떤 토픽도 구독하지 않는다.
  deviceId: '',
  topicPrefix: 'bewithyou',
};

// AsyncStorage 키 (기존 'userInfoData', 'userSettingData'와 같은 방식)
export const MQTT_SETTINGS_KEY = 'mqttSettingData';
export const MQTT_CLIENT_ID_KEY = 'mqttClientId';

// 계약(contract)에 정해진 시간 값 (초)
export const ALERT_MAX_AGE_SEC = 120;
export const STATUS_MAX_AGE_SEC = 90;
