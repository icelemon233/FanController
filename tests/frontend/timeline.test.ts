import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoSnapshot } from '../../src/features/fans/api/demoData.ts';
import {
  appendSample,
  monitorWindow,
  resizeCursor,
  nearestSample,
  peakValue,
  plotLines,
  primaryChannel,
  rpmSeries,
  type Sample,
} from '../../src/features/fans/timeline.ts';

const at = (seconds: number) =>
  createDemoSnapshot(new Date(1700000000000 + seconds * 1000).toISOString());
test('history distinguishes standby RPM, lost sensors, changed order and firmware ownership', () => {
  const snapshot = at(0),
    channel = snapshot.Snapshot.Channels[3];
  assert.ok(channel);
  assert.equal(primaryChannel(snapshot), channel);
  const list = snapshot.Snapshot.Sensors;
  const fan = list.find((s) => s.Id === channel.DefaultRpmId);
  assert.ok(fan);
  fan.Value = 0;
  const a = appendSample([], snapshot);
  assert.equal(a[0]?.channels.get(channel.Id)?.owner, 'hardware');
  const next = at(1);
  next.Snapshot.Channels.reverse();
  next.Snapshot.Sensors = next.Snapshot.Sensors.filter((s) => s.Id !== fan.Id);
  const b = appendSample(a, next);
  assert.deepEqual(rpmSeries(b, channel.Id), [0, null]);
  assert.equal(peakValue([null, null]), null);
  assert.equal(peakValue([null, 0]), 0);
  const ch = next.Snapshot.Channels[0];
  assert.ok(ch);
  ch.Owned = true;
  ch.Target = 27;
  const c = appendSample(b, next);
  assert.equal(c.length, 2);
  assert.equal(c[1]?.channels.get(ch.Id)?.target, 27);
  assert.equal(c[0]?.channels.get(ch.Id)?.target, null);
});
test('charts never interpolate across a telemetry outage, stale sample or clock jump', () => {
  let rows: readonly Sample[] = [];
  for (const t of [0, 1, 2, 25, 26]) rows = appendSample(rows, at(t));
  const origin = rows[0]?.at ?? 0;
  const path = plotLines(rows, [0, 5, null, 3, 2], origin, origin + 26000, 10);
  assert.equal(path.match(/M/g)?.length, 2);
  assert.equal(nearestSample(rows, origin + 11000), undefined);
  assert.equal(nearestSample(rows, origin + 25800), rows[4]);
  assert.equal(appendSample(rows, at(24)), rows);
  assert.equal(appendSample(rows, at(1)).length, 1);
  assert.equal(appendSample(rows, at(400)).length, 1);
});
test('history has both time and memory bounds and ignores invalid times', () => {
  let rows: readonly Sample[] = [];
  for (let i = 0; i < 445; i++) rows = appendSample(rows, at(i / 4));
  assert.equal(rows.length, 360);
  const invalid = at(0);
  invalid.Snapshot.Time = 'invalid';
  assert.equal(appendSample(rows, invalid), rows);
});

test('an owned motherboard channel takes priority over an unmanaged GPU', () => {
  const snapshot = at(0);
  const cpu = snapshot.Snapshot.Channels[0];
  assert.ok(cpu);
  cpu.Owned = true;
  assert.equal(primaryChannel(snapshot), cpu);
  const gpu = snapshot.Snapshot.Channels[3];
  assert.ok(gpu);
  gpu.Owned = true;
  assert.equal(primaryChannel(snapshot), gpu);
});
test('home can recover when no adjustable channels exist', () => {
  const snapshot = at(0);
  snapshot.Snapshot.Channels = [];
  assert.equal(primaryChannel(snapshot), undefined);
  assert.equal(appendSample([], snapshot)[0]?.channels.size, 0);
});
test('a stale control or a channel error never becomes a false output percentage', () => {
  const snapshot = at(2);
  const ch = snapshot.Snapshot.Channels[3];
  assert.ok(ch);
  ch.Owned = true;
  ch.Target = 81;
  ch.Error = '故障';
  const point = appendSample([], snapshot)[0]?.channels.get(ch.Id);
  assert.equal(point?.target, null);
  assert.equal(point?.owner, 'fault');
});
test('unavailable and invalid fan timestamps are gaps', () => {
  const snapshot = at(2),
    ch = snapshot.Snapshot.Channels[3];
  assert.ok(ch);
  const sensor = snapshot.Snapshot.Sensors.find((s) => s.Id === ch.DefaultRpmId);
  assert.ok(sensor);
  sensor.Time = 'bad date';
  assert.equal(appendSample([], snapshot)[0]?.channels.get(ch.Id)?.rpm, null);
  sensor.Time = at(-8).Snapshot.Time;
  assert.equal(appendSample([], snapshot)[0]?.channels.get(ch.Id)?.rpm, null);
});
test('the 5 minute view excludes older data after sleep', () => {
  let rows: readonly Sample[] = [];
  for (const t of [0, 2, 3, 201, 302]) rows = appendSample(rows, at(t));
  assert.deepEqual(
    rows.map((r) => r.at - 1700000000000),
    [2000, 3000, 201000, 302000],
  );
});

test('fixed five-minute history survives new samples and pointer exit until Latest', () => {
  let rows: readonly Sample[] = [];
  for (const t of [0, 1, 100, 299, 300]) rows = appendSample(rows, at(t));
  const first = rows[0];
  const end = rows.at(-1);
  assert.ok(first && end);
  const cursor = { at: first.at, end: end.at, timeline: rows, snapshot: at(300) };
  for (let t = 301; t <= 605; t++) rows = appendSample(rows, at(t));
  const view = monitorWindow(rows, '5', cursor, null);
  assert.ok(view);
  assert.equal(view.start, first.at);
  assert.equal(view.last, end.at);
  assert.equal(view.selected, first);
  assert.equal(view.samples.length, 5);
  assert.equal(monitorWindow(rows, '5', cursor, 0.75)?.selected, first);
  const narrow = resizeCursor(cursor, '1');
  assert.ok(narrow);
  const moved = monitorWindow(rows, '1', { ...narrow, at: first.at + 25000 }, null);
  assert.equal(moved?.selected, undefined);
  assert.equal(moved?.start, first.at);
  assert.equal(resizeCursor(narrow, '5')?.end, end.at);
  const pointer = monitorWindow(rows, '5', null, 0.5);
  assert.ok(pointer?.inspecting);
  const live = monitorWindow(rows, '5', null, null);
  assert.equal(live?.selected, rows.at(-1));
  assert.equal(live?.inspecting, false);
  assert.equal(live?.start, first.at + 305000);
});

test('a hotspot-only sample does not create a duplicate GPU core trace', () => {
  const snapshot = at(0);
  const demo = snapshot.Snapshot.Sensors.find((s) => s.Kind === 'Temperature');
  assert.ok(demo);
  snapshot.Snapshot.Sensors = [
    { ...demo, Id: 'adlx/8/fan/hotspot', Name: 'GPU 热点', Group: 'GPU', Value: 75 },
    { ...demo, Id: 'adlx/8/fan/usage', Name: 'GPU 负载', Kind: 'Load', Group: 'GPU', Value: 95 },
  ];
  const sample = appendSample([], snapshot)[0];
  assert.equal(sample?.gpu, null);
  assert.equal(sample?.cpu, null);
  assert.equal(sample?.hotspot, 75);
});
