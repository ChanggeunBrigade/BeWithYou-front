import {
  buildBrokerUri,
  buildTopics,
  createAlertDeduper,
  evaluateAlert,
  generateClientId,
  interpretStatus,
  isValidDeviceId,
  nextStatusNotification,
  normalizeSettings,
  parseAlert,
  parseStatus,
  validateSettings,
} from '../components/mqttLogic';
import {DEFAULT_MQTT_SETTINGS} from '../components/mqttConfig';

const NOW = 1_700_000_000;
const alert = (over = {}) =>
  JSON.stringify({v: 1, type: 'fall', device: 'pi1', ts: NOW - 1.5, ...over});
const status = (over = {}) =>
  JSON.stringify({
    v: 1,
    device: 'pi1',
    status: 'online',
    reason: null,
    ts: NOW - 5,
    ...over,
  });

describe('topics and settings', () => {
  it('builds per-device topics with the default prefix', () => {
    expect(buildTopics(undefined, 'pi1')).toEqual({
      alert: 'bewithyou/pi1/alert',
      status: 'bewithyou/pi1/status',
    });
    expect(buildTopics('/custom/', 'pi1').alert).toBe('custom/pi1/alert');
  });

  it('builds broker uri for plain and TLS', () => {
    expect(buildBrokerUri({host: 'h', port: 1883, tls: false})).toBe(
      'mqtt://h:1883',
    );
    expect(buildBrokerUri({host: 'h', port: 8883, tls: true})).toBe(
      'mqtts://h:8883',
    );
  });

  it('validates device IDs (no MQTT wildcards or separators)', () => {
    expect(isValidDeviceId('raspberrypi')).toBe(true);
    expect(isValidDeviceId('pi-1_a.b')).toBe(true);
    expect(isValidDeviceId('')).toBe(false);
    expect(isValidDeviceId('a/b')).toBe(false);
    expect(isValidDeviceId('#')).toBe(false);
    expect(isValidDeviceId('+')).toBe(false);
    expect(isValidDeviceId(undefined)).toBe(false);
  });

  it('normalizes stored settings onto defaults', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_MQTT_SETTINGS);
    const s = normalizeSettings({port: '8883', tls: true, deviceId: ' pi1 '});
    expect(s.port).toBe(8883);
    expect(s.tls).toBe(true);
    expect(s.deviceId).toBe('pi1');
    expect(s.host).toBe(DEFAULT_MQTT_SETTINGS.host);
  });

  it('reports field errors', () => {
    const bad = validateSettings({deviceId: '', host: 'a b', port: 70000});
    expect(bad.ok).toBe(false);
    expect(Object.keys(bad.errors).sort()).toEqual([
      'deviceId',
      'host',
      'port',
    ]);
    expect(
      validateSettings({deviceId: 'pi1', host: 'broker.example', port: 8883})
        .ok,
    ).toBe(true);
  });

  it('generates short unique client IDs', () => {
    const a = generateClientId();
    const b = generateClientId();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^bwy-[0-9a-z]{16}$/);
    expect(a.length).toBeLessThanOrEqual(23);
  });
});

describe('alerts', () => {
  it('accepts a valid fresh alert', () => {
    expect(evaluateAlert(alert(), 'pi1', NOW, createAlertDeduper())).toEqual({
      trigger: true,
      ts: NOW - 1.5,
    });
  });

  it.each([
    ['test', 'not-json'],
    ['alert', 'not-json'],
    ['', 'not-json'],
    ['null', 'not-json'],
    ['[1]', 'not-json'],
    ['42', 'not-json'],
    [alert({type: 'heartbeat'}), 'wrong-type'],
    [alert({device: 'other'}), 'wrong-device'],
    [alert({device: undefined}), 'wrong-device'],
    [alert({ts: '1700000000'}), 'bad-ts'],
    [alert({ts: null}), 'bad-ts'],
  ])('ignores %p (%s)', (raw, reason) => {
    expect(evaluateAlert(raw, 'pi1', NOW, createAlertDeduper())).toEqual({
      trigger: false,
      reason,
    });
  });

  it('ignores everything when no device is configured', () => {
    expect(parseAlert(alert({device: ''}), '').ok).toBe(false);
  });

  it('ignores alerts older than 120s', () => {
    const d = createAlertDeduper();
    expect(evaluateAlert(alert({ts: NOW - 120}), 'pi1', NOW, d).trigger).toBe(
      true,
    );
    expect(evaluateAlert(alert({ts: NOW - 121}), 'pi1', NOW, d)).toEqual({
      trigger: false,
      reason: 'stale',
    });
    expect(evaluateAlert(alert({ts: NOW + 500}), 'pi1', NOW, d).reason).toBe(
      'stale',
    );
  });

  it('dedupes the same ts but accepts a new one', () => {
    const d = createAlertDeduper();
    expect(evaluateAlert(alert(), 'pi1', NOW, d).trigger).toBe(true);
    expect(evaluateAlert(alert(), 'pi1', NOW + 1, d)).toEqual({
      trigger: false,
      reason: 'duplicate',
    });
    expect(
      evaluateAlert(alert({ts: NOW + 30}), 'pi1', NOW + 31, d).trigger,
    ).toBe(true);
  });

  it('prunes old dedupe entries', () => {
    const d = createAlertDeduper(120);
    d.markIfNew(1, NOW);
    d.markIfNew(2, NOW + 300);
    expect(d.size()).toBe(1);
  });
});

describe('status', () => {
  it('parses a valid status', () => {
    expect(parseStatus(status({reason: 'no csi'}), 'pi1')).toEqual({
      ok: true,
      status: {status: 'online', reason: 'no csi', ts: NOW - 5},
    });
  });

  it.each([
    ['nope', 'not-json'],
    [status({device: 'x'}), 'wrong-device'],
    [status({status: 'sleeping'}), 'bad-status'],
    [status({ts: undefined}), 'bad-ts'],
  ])('rejects %p', (raw, reason) => {
    expect(parseStatus(raw, 'pi1')).toEqual({ok: false, reason});
  });

  it('interprets connection, missing and stale status', () => {
    const s = parseStatus(status(), 'pi1').status;
    expect(interpretStatus(s, NOW, false).state).toBe('disconnected');
    expect(interpretStatus(null, NOW, true).state).toBe('unknown');
    expect(interpretStatus(s, NOW, true)).toEqual({
      state: 'online',
      reason: null,
    });
    expect(interpretStatus(s, s.ts + 90, true).state).toBe('online');
    expect(interpretStatus(s, s.ts + 91, true).state).toBe('stale');
    const off = parseStatus(
      status({status: 'offline', reason: 'lwt'}),
      'pi1',
    ).status;
    expect(interpretStatus(off, NOW, true)).toEqual({
      state: 'offline',
      reason: 'lwt',
    });
  });
});

describe('status notifications', () => {
  const run = states => {
    let last = null;
    return states.map(state => {
      const r = nextStatusNotification(last, state);
      last = r.lastNotified;
      return r.notify;
    });
  };

  it('does not notify on repeated heartbeats or initial online', () => {
    expect(run(['unknown', 'online', 'online', 'online'])).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });

  it('notifies once when going down and once on recovery', () => {
    expect(
      run(['online', 'offline', 'offline', 'stale', 'online', 'online']),
    ).toEqual([null, 'down', null, null, 'recovered', null]);
  });

  it('notifies when initial state is down and on degraded <-> offline', () => {
    expect(run(['offline', 'degraded', 'degraded', 'offline'])).toEqual([
      'down',
      'down',
      null,
      'down',
    ]);
  });

  it('ignores app-side disconnects', () => {
    expect(
      run(['online', 'disconnected', 'unknown', 'online', 'not-configured']),
    ).toEqual([null, null, null, null, null]);
    expect(run(['offline', 'disconnected', 'offline'])).toEqual([
      'down',
      null,
      null,
    ]);
  });
});
