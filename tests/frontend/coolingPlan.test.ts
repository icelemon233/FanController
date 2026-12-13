import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSnapshot } from '../../src/features/fans/api/demoData.ts';
import {
  createPlanDraft,
  curveLabel,
  planError,
  planProfiles,
  quietProfile,
  presetResponse,
} from '../../src/features/fans/coolingPlan.ts';
import {
  profileFor,
  evaluateProfile,
  readSourceTemperature,
  validateProfile,
} from '../../src/features/fans/model.ts';

test('quiet-first draft separates CPU/case curves and leaves GPU automatic without changing telemetry', () => {
  const snapshot = createDemoSnapshot();
  const original = structuredClone(snapshot);
  const entries = createPlanDraft(snapshot);
  assert.deepEqual(
    entries.map((entry) => entry.included),
    [true, true, true, false],
  );
  assert.deepEqual(
    entries.map((entry) => entry.profile.Source),
    ['group/cpu', 'group/mix', 'group/mix', 'group/gpu'],
  );
  assert.equal(entries[0]?.profile.RiseSeconds, 3);
  assert.equal(entries[1]?.profile.FallSeconds, 30);
  assert.notDeepEqual(entries[0]?.profile.Points, entries[1]?.profile.Points);
  assert.equal(planProfiles(entries)[3]?.Mode, 0);
  assert.deepEqual(snapshot, original);
});

test('unknown ports and pumps require explicit identification; detected pumps cannot be relabelled into a plan', () => {
  const snapshot = createDemoSnapshot();
  const unknown = snapshot.Snapshot.Channels[1],
    pump = snapshot.Snapshot.Channels[2];
  const unknownRecommendation = snapshot.Recommendations[1],
    pumpRecommendation = snapshot.Recommendations[2];
  assert.ok(unknown && pump && unknownRecommendation && pumpRecommendation);
  unknown.Name = 'Fan #1';
  unknownRecommendation.Role = 'Unknown';
  pump.Name = 'AIO Pump';
  pumpRecommendation.Role = 'Pump';
  const entries = createPlanDraft(snapshot);
  assert.equal(entries[1]?.included, false);
  assert.equal(entries[2]?.included, false);
  const entry = entries[1];
  assert.ok(entry);
  entry.included = true;
  assert.match(planError(entries, snapshot) ?? '', /用途/);
  entry.profile.Role = 'Case';
  assert.equal(planError(entries, snapshot), null);
  const pumpEntry = entries[2];
  assert.ok(pumpEntry);
  pumpEntry.included = true;
  pumpEntry.profile.Role = 'Case';
  assert.match(planError(entries, snapshot) ?? '', /水泵/);
});

test('saved curves, stable minima, names, manual control and exclusions are retained', () => {
  const snapshot = createDemoSnapshot(),
    channel = snapshot.Snapshot.Channels[0];
  assert.ok(channel);
  const profile = {
    ...quietProfile(channel, snapshot),
    Minimum: 62,
    Name: '散热器',
    Mode: 1 as const,
    Manual: 68,
    Excluded: true,
  };
  snapshot.Profiles = [profile];
  const entries = createPlanDraft(snapshot),
    draft = entries[0];
  assert.ok(draft);
  assert.equal(draft.included, false);
  assert.equal(draft.profile.Minimum, 62);
  assert.equal(draft.profile.Mode, 1);
  draft.included = true;
  const submitted = planProfiles(entries);
  draft.profile.Manual = 80;
  assert.equal(submitted[0]?.Manual, 68);
  assert.equal(profile.Manual, 68);
  assert.equal(curveLabel(submitted[0] ?? profile), '固定输出 68%');
});

test('active profiles take precedence over saved records when persistence fails', () => {
  const snapshot = createDemoSnapshot(),
    channel = snapshot.Snapshot.Channels[0];
  assert.ok(channel);
  const old = quietProfile(channel, snapshot);
  snapshot.Profiles = [old];
  channel.Owned = true;
  channel.Mode = 1;
  channel.ActiveProfile = { ...old, Mode: 1, Manual: 73, Name: '正在使用的设置', Minimum: 42 };
  const draft = createPlanDraft(snapshot)[0];
  assert.ok(draft);
  assert.equal(draft.profile.Manual, 73);
  assert.equal(profileFor(channel, snapshot).Name, '正在使用的设置');
  assert.equal(snapshot.Profiles[0]?.Manual, old.Manual);
});

test('reopening a released plan retains an explicitly included GPU and an inactive custom curve', () => {
  const snapshot = createDemoSnapshot();
  const gpu = snapshot.Snapshot.Channels[3];
  const cpu = snapshot.Snapshot.Channels[0];
  assert.ok(gpu && cpu);
  const selected = { ...quietProfile(gpu, snapshot), Minimum: 23, RiseSeconds: 0, FallSeconds: 0 };
  const inactive = {
    ...quietProfile(cpu, snapshot),
    Mode: 0 as const,
    Excluded: false,
    Source: 'demo/cpu',
    Points: selected.Points,
  };
  snapshot.Profiles = [selected, inactive];
  snapshot.Snapshot.Sensors = [];
  const draft = createPlanDraft(snapshot);
  assert.equal(draft.find((entry) => entry.profile.Id === gpu.Id)?.included, true);
  assert.equal(draft.find((entry) => entry.profile.Id === cpu.Id)?.included, false);
  assert.deepEqual(
    planProfiles(draft).find((profile) => profile.Id === gpu.Id),
    selected,
  );
  assert.deepEqual(
    planProfiles(draft).find((profile) => profile.Id === cpu.Id),
    { ...inactive, Excluded: true },
  );
  assert.match(planError(draft, snapshot) ?? '', /温度/);
});

test('unselected owned fans are explicitly restored, never silently left controlled', () => {
  const snapshot = createDemoSnapshot(),
    channel = snapshot.Snapshot.Channels[0];
  assert.ok(channel);
  channel.Owned = true;
  const draft = createPlanDraft(snapshot),
    entry = draft[0];
  assert.ok(entry);
  entry.included = false;
  const profile = planProfiles(draft)[0];
  assert.equal(profile?.Mode, 0);
  assert.equal(profile?.Excluded, true);
});

test('CPU-only plans work and missing custom, mixed or stale sources block preview', () => {
  const snapshot = createDemoSnapshot();
  snapshot.Snapshot.Sensors = snapshot.Snapshot.Sensors.filter((sensor) => sensor.Group !== 'GPU');
  const draft = createPlanDraft(snapshot),
    entry = draft[1];
  assert.ok(entry);
  assert.equal(entry.profile.Source, 'group/cpu');
  assert.equal(planError(draft, snapshot), null);
  entry.profile.Source = 'group/mix';
  assert.match(planError(draft, snapshot) ?? '', /不可用/);
  entry.profile.Source = 'group/unknown';
  assert.match(planError(draft, snapshot) ?? '', /不可用/);
  const sensor = snapshot.Snapshot.Sensors.find((item) => item.Group === 'CPU');
  assert.ok(sensor);
  entry.profile.Source = sensor.Id;
  sensor.Time = new Date(Date.parse(snapshot.Snapshot.Time) - 5000).toISOString();
  assert.equal(readSourceTemperature(snapshot.Snapshot, sensor.Id), null);
  assert.match(planError(draft, snapshot) ?? '', /温度/);
});

test('removed or duplicate channels and invalid response times cannot be submitted', () => {
  const snapshot = createDemoSnapshot(),
    entries = createPlanDraft(snapshot),
    first = entries[0];
  assert.ok(first);
  assert.match(planError([...entries, first], snapshot) ?? '', /重复/);
  first.profile.RiseSeconds = Number.NaN;
  assert.match(validateProfile(first.profile) ?? '', /平滑/);
  first.profile.RiseSeconds = 3;
  first.profile.FallSeconds = 121;
  assert.match(validateProfile(first.profile) ?? '', /平滑/);
  snapshot.Snapshot.Channels.shift();
  assert.match(planError(entries, snapshot) ?? '', /通道已变化/);
});

test('reviewed curve values include the effective minimum and make no RPM estimate', () => {
  const snapshot = createDemoSnapshot(),
    channel = snapshot.Snapshot.Channels[1];
  assert.ok(channel);
  const profile = quietProfile(channel, snapshot);
  profile.Minimum = 45;
  assert.match(curveLabel(profile), /30°C → 45%/);
  assert.doesNotMatch(curveLabel(profile), /RPM/);
});

test('quiet GPU curve keeps a low-load plateau without lowering high temperature output or calibration', () => {
  const snapshot = createDemoSnapshot();
  const gpu = snapshot.Snapshot.Channels[3];
  assert.ok(gpu);
  const quiet = quietProfile(gpu, snapshot);
  assert.equal(quiet.Minimum, 25);
  assert.deepEqual(
    quiet.Points.map((p) => [p.Temperature, p.Duty]),
    [
      [30, 25],
      [52, 25],
      [60, 36],
      [72, 53],
      [85, 100],
    ],
  );
  assert.equal(evaluateProfile(quiet, 51), 25);
  assert.equal(evaluateProfile(quiet, 54), 27.75);
  const before = {
    ...quiet,
    Points: quiet.Points.map((p, i) => (i === 1 ? { Temperature: 50, Duty: 27 } : p)),
  };
  for (let deg = 60; deg <= 110; deg += 0.25)
    assert.equal(evaluateProfile(quiet, deg), evaluateProfile(before, deg));
  assert.deepEqual([quiet.RiseSeconds, quiet.FallSeconds], [2, 15]);
  for (const Minimum of [23, 31, 44]) {
    const saved = { ...quiet, Minimum, Manual: 66 };
    snapshot.Profiles = [saved];
    const draft = quietProfile(gpu, snapshot);
    assert.equal(draft.Minimum, Minimum);
    assert.equal(draft.Manual, 66);
    assert.equal(evaluateProfile(draft, 50), Math.max(Minimum, 25));
    const second = draft.Points[1];
    assert.ok(second);
    second.Duty = 99;
    assert.equal(presetResponse('GPU', '静音').Points[1]?.Duty, 25);
    assert.equal(saved.Points[1]?.Duty, 25);
  }
});

test('automatic and cooling modes retain their original GPU anchors', () => {
  assert.deepEqual(
    presetResponse('GPU', '均衡').Points.map((p) => [p.Temperature, p.Duty]),
    [
      [30, 30],
      [50, 35],
      [60, 46],
      [72, 65],
      [85, 100],
    ],
  );
  assert.deepEqual(
    presetResponse('GPU', '强冷').Points.map((p) => [p.Temperature, p.Duty]),
    [
      [30, 40],
      [50, 48],
      [60, 60],
      [72, 80],
      [85, 100],
    ],
  );
});
