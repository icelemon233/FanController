const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createControlSession } = require('../../desktop/control-session.cjs');
const { createControlEvents } = require('../../desktop/control-events.cjs');

function snapshot(session = 'initial', token = 'selected', owned = false) {
  return {
    Type: 'snapshot',
    Snapshot: {
      SessionId: session,
      PlanToken: token,
      HasLastPlan: !!token,
      Sensors: [{ Kind: 'Temperature', Group: 'GPU', Name: 'GPU 热点', Value: 106 }],
      Channels: [
        {
          Id: 'fan',
          Group: 'GPU',
          Owned: owned,
          ActiveProfile: owned ? {} : null,
          Status: '随温度调节',
          Target: 40,
        },
      ],
    },
    Profiles: [{ Mode: 2 }],
  };
}

test('automatic startup uses only last applied settings and respects manual release', () => {
  const state = createControlSession();
  const initial = snapshot();
  const auto = { ResumeOnStartup: true, LastPlanOnly: true };
  assert.equal(state.resumeAction(initial, auto), 'resumeLast');
  assert.equal(state.resumeAction(initial, {}), undefined);
  initial.Snapshot.HasLastPlan = false;
  assert.equal(state.resumeAction(initial, auto), undefined);
  assert.equal(state.resumeAction(initial, { ResumeOnStartup: true }), undefined);
  delete initial.Snapshot.HasLastPlan;
  assert.equal(state.resumeAction(initial, auto), undefined);
  assert.equal(state.resumeAction(initial, { ResumeOnStartup: true }), 'resumeSaved');
});

test('only a new worker with the last acknowledged active plan can recover control once', () => {
  const state = createControlSession();
  const previous = snapshot('first', 'a', true);
  const next = snapshot('second', 'a');
  state.observe(previous.Snapshot);
  assert.equal(state.resumeAction(previous), undefined);
  assert.equal(state.resumeAction(snapshot('first', 'a')), undefined);
  state.observe(next.Snapshot);
  assert.equal(state.resumeAction(next), 'resumeLast');
  assert.equal(state.resumeAction(next), undefined);
  state.observe(previous.Snapshot);
  assert.equal(state.resumeAction(snapshot('second', 'b')), undefined);
  state.observe(previous.Snapshot);
  state.observe(snapshot('first', 'a').Snapshot);
  assert.equal(state.resumeAction(next), undefined);
  state.observe(previous.Snapshot);
  state.clear();
  assert.equal(state.resumeAction(next), undefined);
});

test('bounded history records transitions and real sensor peaks, not repeated telemetry', () => {
  const log = createControlEvents([{ time: 'invalid', message: 'bad' }]);
  const frame = snapshot('first', 'a', true);
  const channel = frame.Snapshot.Channels[0];
  assert.equal(log.update(frame), undefined);
  channel.Status = '显卡热点保护 · 最高输出';
  channel.Target = 100;
  assert.match(log.update(frame)[0].message, /热点 106°C/);
  assert.equal(log.update(frame), undefined);
  channel.Status = '随温度调节';
  channel.Target = 50;
  const saved = log.update(frame);
  assert.equal(saved.length, 2);
  assert.match(saved[0].message, /恢复常规/);
  assert.equal(log.update({ Type: 'service-error' }).length, 3);
  assert.equal(log.update({ Type: 'service-error' }), undefined);
  assert.equal(log.update(frame).length, 4);
  for (let i = 0; i < 60; i++) {
    channel.Target = i % 2 === 0 ? 92 : 45;
    log.update(frame);
  }
  assert.equal(frame.Snapshot.ControlEvents.length, 30);
  assert.equal(saved.length, 2);
  const restarted = createControlEvents(frame.Snapshot.ControlEvents);
  const other = snapshot();
  restarted.update(other);
  assert.deepEqual(other.Snapshot.ControlEvents, frame.Snapshot.ControlEvents);
});

test('tray shortcuts follow eligibility, ownership and connection health even when the window is hidden', () => {
  const { trayAvailability } = require('../../desktop/control-session.cjs');
  const latest = snapshot();
  const client = { healthy: true, latest };
  latest.Recommendations = [{ Eligible: false }];
  const disabled = { preset: false, release: false };
  assert.deepEqual(trayAvailability(client, false), disabled);
  latest.Recommendations[0].Eligible = true;
  assert.deepEqual(trayAvailability(client, false), { preset: true, release: false });
  latest.Snapshot.Channels[0].Owned = true;
  assert.deepEqual(trayAvailability(client, false), { preset: true, release: true });
  assert.deepEqual(trayAvailability(client, true), disabled);
  client.healthy = false;
  assert.deepEqual(trayAvailability(client, false), disabled);
  client.healthy = true;
  latest.Snapshot.Channels[0].Owned = false;
  latest.Snapshot.Channels[0].Error = 'reset required';
  latest.Recommendations[0].Eligible = false;
  assert.deepEqual(trayAvailability(client, false), { preset: false, release: true });
});

test('a confirmed wait can be cancelled in the tray without replaying an older session', () => {
  const { trayAvailability } = require('../../desktop/control-session.cjs');
  const state = createControlSession();
  const latest = snapshot('worker-a', 'token');
  latest.RecoveryPending = true;
  latest.Snapshot.Channels = [];
  const client = { latest, healthy: true };
  assert.deepEqual(trayAvailability(client, false), { preset: false, release: true });
  assert.deepEqual(trayAvailability(client, true), { preset: false, release: false });
  state.observe(latest.Snapshot, latest.RecoveryPending);
  assert.equal(state.resumeAction(latest, { ResumeOnStartup: true }), undefined);
  assert.equal(state.resumeAction(snapshot('worker-b', 'other')), undefined);
  state.observe(latest.Snapshot, true);
  assert.equal(state.resumeAction(snapshot('worker-b', 'token')), 'resumeLast');
  state.observe(latest.Snapshot, true);
  state.clear();
  assert.equal(state.resumeAction(snapshot('worker-b', 'token')), undefined);
});

test('recovery history distinguishes waiting, cancellation and a confirmed return', () => {
  const events = createControlEvents();
  const waiting = { ...snapshot(), RecoveryPending: true };
  assert.match(events.update(waiting)[0].message, /等待/);
  assert.equal(events.update(waiting), undefined);
  assert.match(events.update(snapshot('initial', '', false))[0].message, /取消/);
  events.update(waiting);
  assert.match(events.update(snapshot('initial', 'selected', true))[0].message, /已恢复调节/);
  events.update(waiting);
  assert.match(events.update(snapshot('initial', 'selected', false))[0].message, /未恢复/);
});

test('GPU speed rises are scoped to one card and suppressed during interruptions and alerts', () => {
  const log = createControlEvents();
  const sample = snapshot('first', 'a', true);
  const frame = sample.Snapshot;
  const channel = frame.Channels[0];
  channel.Id = 'adlx/8/fan';
  function poll(second, rpm) {
    frame.Time = '/Date(' + (1700000000000 + second * 1000) + ')/';
    frame.Sensors = [
      ['rpm', 'Fan', rpm],
      ['hotspot', 'Temperature', 75],
      ['temperature', 'Temperature', 54],
      ['usage', 'Load', 87],
      ['board', 'Power', 212],
    ].map(([key, Kind, Value]) => ({
      Id: channel.Id + '/' + key,
      Kind,
      Value,
      Time: frame.Time,
      Group: 'GPU',
    }));
    frame.Sensors.unshift({ ...frame.Sensors[1], Id: 'adlx/3/fan/hotspot', Value: 97 });
    return log.update(sample);
  }
  assert.equal(poll(1, 1310), undefined);
  assert.equal(poll(2, 1542), undefined);
  const event = poll(5, 1760)[0].message;
  assert.match(event, /1310 → 1760 RPM.*下限 40%.*核心 54°C.*热点 75°C.*负载 87%.*212 W/);
  assert.doesNotMatch(event, /97/);
  assert.equal(poll(6, 2241), undefined);
  assert.equal(poll(10, 1220), undefined);
  assert.equal(poll(13, 2087), undefined);
  assert.equal(poll(152, 1240), undefined);
  assert.equal(poll(164, 2370), undefined);
  assert.equal(poll(166, 1290), undefined);
  channel.Status = '驱动曲线已恢复';
  assert.match(poll(167, 2050)[0].message, /驱动曲线已恢复/);
  assert.equal(frame.ControlEvents.length, 2);
  channel.Status = '随温度调节';
  assert.equal(poll(169, 1234), undefined);
  frame.SessionId = 'next';
  assert.equal(poll(172, 2000), undefined);
});
