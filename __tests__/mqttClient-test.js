// 공용 MQTT 모듈의 동작을 네이티브 모듈 대신 가짜 클라이언트로 확인한다.

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: {
    createChannel: jest.fn(async ({id}) => id),
    displayNotification: jest.fn(async () => {}),
  },
  AndroidImportance: {DEFAULT: 3, HIGH: 4},
}));

jest.mock('sp-react-native-mqtt', () => {
  const created = [];
  const makeClient = options => {
    const handlers = {};
    const c = {
      options,
      handlers,
      subscribed: [],
      unsubscribed: [],
      published: [],
      connected: false,
      connectCalls: 0,
      on: (event, cb) => {
        handlers[event] = cb;
      },
      connect: () => {
        c.connectCalls += 1;
      },
      disconnect: () => {},
      subscribe: (topic, qos) => c.subscribed.push([topic, qos]),
      unsubscribe: topic => c.unsubscribed.push(topic),
      publish: (...args) => c.published.push(args),
      isConnected: () => Promise.resolve(c.connected),
      // 테스트용 헬퍼
      fire: (event, payload) => handlers[event] && handlers[event](payload),
    };
    return c;
  };
  return {
    __esModule: true,
    default: {
      created,
      createClient: jest.fn(async options => {
        const c = makeClient(options);
        created.push(c);
        return c;
      }),
      removeClient: jest.fn(),
    },
  };
});

const flush = () => new Promise(resolve => setImmediate(resolve));
const nowSec = () => Date.now() / 1000;

let mqttClient;
let MQTT;
let notifee;
let AsyncStorage;

beforeEach(() => {
  jest.resetModules();
  mqttClient = require('../components/mqttClient').default;
  MQTT = require('sp-react-native-mqtt').default;
  notifee = require('@notifee/react-native').default;
  AsyncStorage = require('@react-native-async-storage/async-storage');
  MQTT.created.length = 0;
  MQTT.createClient.mockClear();
  notifee.displayNotification.mockClear();
});

afterEach(async () => {
  await mqttClient.stop();
  await AsyncStorage.clear();
});

async function startConnected() {
  await mqttClient.saveSettings({deviceId: 'pi1'});
  const client = MQTT.created[MQTT.created.length - 1];
  client.connected = true;
  client.fire('connect', {reconnect: false});
  return client;
}

it('does not connect until a device ID is configured', async () => {
  await mqttClient.start();
  expect(MQTT.createClient).not.toHaveBeenCalled();
  expect(mqttClient.getState().detector.state).toBe('not-configured');
});

it('connects with configured options and subscribes only to the device topics', async () => {
  const client = await startConnected();
  const opts = client.options;
  expect(opts.uri).toBe('mqtt://osm-oracle.kro.kr:7001');
  expect(opts.clientId).toMatch(/^bwy-/);
  expect(opts.clientId).not.toBe('skuBeWithYou');
  expect(opts.auth).toBe(true);
  expect(opts.user).toBe('chang');
  expect(opts.automaticReconnect).toBe(true);
  expect(client.subscribed).toEqual([
    ['bewithyou/pi1/alert', 1],
    ['bewithyou/pi1/status', 1],
  ]);
  expect(client.published).toEqual([]); // 'test' 발행 제거됨
  expect(mqttClient.getState().connected).toBe(true);
});

it('keeps the same persisted client ID across restarts', async () => {
  const first = (await startConnected()).options.clientId;
  await mqttClient.stop();
  // 앱 재시작 흉내: 모듈을 새로 불러오되 저장소 내용은 유지
  const keys = await AsyncStorage.getAllKeys();
  const saved = await AsyncStorage.multiGet(keys);
  jest.resetModules();
  const storage2 = require('@react-native-async-storage/async-storage');
  await storage2.multiSet(saved);
  const again = require('../components/mqttClient').default;
  const MQTT2 = require('sp-react-native-mqtt').default;
  try {
    await again.start();
    const created = MQTT2.created[MQTT2.created.length - 1];
    expect(created.options.clientId).toBe(first);
  } finally {
    await again.stop();
    await storage2.clear();
  }
});

it('only triggers the fall handler for valid, fresh, new alerts', async () => {
  const client = await startConnected();
  const handler = jest.fn();
  mqttClient.setFallHandler(handler);
  const ts = nowSec();
  const send = data =>
    client.fire('message', {topic: 'bewithyou/pi1/alert', data});

  send('test');
  send(JSON.stringify({v: 1, type: 'fall', device: 'other', ts}));
  send(JSON.stringify({v: 1, type: 'fall', device: 'pi1', ts: ts - 600}));
  client.fire('message', {
    topic: 'alert',
    data: JSON.stringify({v: 1, type: 'fall', device: 'pi1', ts}),
  });
  await flush();
  expect(handler).not.toHaveBeenCalled();

  send(JSON.stringify({v: 1, type: 'fall', device: 'pi1', ts}));
  send(JSON.stringify({v: 1, type: 'fall', device: 'pi1', ts}));
  await flush();
  expect(handler).toHaveBeenCalledTimes(1);
});

it('falls back to the default handler when no screen handler is set', async () => {
  const client = await startConnected();
  const fallback = jest.fn();
  const screen = jest.fn();
  mqttClient.setDefaultFallHandler(fallback);
  const off = mqttClient.setFallHandler(screen);
  off();
  client.fire('message', {
    topic: 'bewithyou/pi1/alert',
    data: JSON.stringify({v: 1, type: 'fall', device: 'pi1', ts: nowSec()}),
  });
  await flush();
  expect(screen).not.toHaveBeenCalled();
  expect(fallback).toHaveBeenCalledTimes(1);
});

it('tracks detector status and notifies only on changes', async () => {
  const client = await startConnected();
  const states = [];
  mqttClient.subscribe(s => states.push(s.detector.state));
  const status = (s, ts = nowSec()) =>
    client.fire('message', {
      topic: 'bewithyou/pi1/status',
      data: JSON.stringify({v: 1, device: 'pi1', status: s, reason: null, ts}),
    });

  status('online');
  status('online');
  await flush();
  expect(notifee.displayNotification).not.toHaveBeenCalled();

  status('offline');
  status('offline');
  await flush();
  expect(notifee.displayNotification).toHaveBeenCalledTimes(1);
  expect(notifee.displayNotification.mock.calls[0][0].title).toContain(
    '낙상 감지기',
  );
  // 사이렌 채널이 아닌 일반 중요도 채널
  expect(notifee.displayNotification.mock.calls[0][0].android.sound).toBe(
    undefined,
  );

  status('online');
  await flush();
  expect(notifee.displayNotification).toHaveBeenCalledTimes(2);
  expect(states).toContain('offline');
  expect(mqttClient.getState().detector.state).toBe('online');
});

it('treats an old retained status as stale', async () => {
  const client = await startConnected();
  client.fire('message', {
    topic: 'bewithyou/pi1/status',
    data: JSON.stringify({
      v: 1,
      device: 'pi1',
      status: 'online',
      reason: null,
      ts: nowSec() - 300,
    }),
  });
  await flush();
  expect(mqttClient.getState().detector.state).toBe('stale');
});

it('reconnects to the new topics when settings change', async () => {
  const first = await startConnected();
  await mqttClient.saveSettings({deviceId: 'pi2', tls: true, port: 8883});
  expect(first.unsubscribed).toEqual([
    'bewithyou/pi1/alert',
    'bewithyou/pi1/status',
  ]);
  const second = MQTT.created[MQTT.created.length - 1];
  expect(second).not.toBe(first);
  expect(second.options.uri).toBe('mqtts://osm-oracle.kro.kr:8883');
  expect(second.options.tls).toBe(true);
  second.fire('connect', {reconnect: false});
  expect(second.subscribed[0][0]).toBe('bewithyou/pi2/alert');
});
