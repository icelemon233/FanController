import assert from 'node:assert/strict';
import test from 'node:test';
import { channelAvailability, summarizeFans } from '../../src/features/fans/model.ts';
import { createDemoSnapshot } from '../../src/features/fans/api/demoData.ts';
import { createPlanDraft, quietProfile } from '../../src/features/fans/coolingPlan.ts';
import {
  controlChoice,
  currentPlan,
  updatePlanEdits,
  effectiveProfile,
  prepareSingleProfile,
  sameFanProfile,
  planChanges,
  singleFanDraft,
  singleFanError,
} from '../../src/features/fans/editorDraft.ts';

test('single-fan edits preserve active parameters and never prepare commands for other channels', () => {
  const snapshot = createDemoSnapshot();
  const channel = snapshot.Snapshot.Channels[0];
  assert.ok(channel);
  const saved = quietProfile(channel, snapshot);
  snapshot.Profiles = [saved];
  channel.Owned = true;
  channel.ActiveProfile = { ...saved, Name: '当前运行曲线', Minimum: 44, Source: 'group/mix' };
  const original = structuredClone(snapshot);
  const draft = singleFanDraft(channel, snapshot);
  assert.equal(draft.Minimum, 44);
  assert.equal(draft.Source, 'group/mix');
  draft.Minimum = 52;
  const command = prepareSingleProfile(draft);
  const firstPoint = draft.Points[0];
  assert.ok(firstPoint);
  firstPoint.Duty = 60;
  assert.equal(command.Id, channel.Id);
  assert.equal(command.Minimum, 52);
  assert.equal(command.Points[0]?.Duty, saved.Points[0]?.Duty);
  assert.deepEqual(snapshot, original);
});

test('single-fan validation blocks stale sources and removed devices but permits safe restoration', () => {
  const snapshot = createDemoSnapshot();
  const channel = snapshot.Snapshot.Channels[0];
  assert.ok(channel);
  const draft = singleFanDraft(channel, snapshot);
  assert.equal(singleFanError(draft, snapshot), null);
  draft.Source = 'missing-source';
  assert.match(singleFanError(draft, snapshot) ?? '', /来源不可用/);
  draft.Excluded = true;
  assert.equal(prepareSingleProfile(draft).Mode, 0);
  assert.equal(singleFanError(draft, snapshot), null);
  snapshot.Snapshot.Channels = [];
  assert.match(singleFanError(draft, snapshot) ?? '', /通道已变化/);
});

test('opening the shared editor retains an existing twelve-node curve and rejects invalid numeric ordering', () => {
  const snapshot = createDemoSnapshot();
  const channel = snapshot.Snapshot.Channels[0];
  assert.ok(channel);
  const saved = {
    ...quietProfile(channel, snapshot),
    Points: Array.from({ length: 12 }, (_, i) => ({ Temperature: 20 + i * 8, Duty: 20 + i * 7 })),
  };
  snapshot.Profiles = [saved];
  const draft = singleFanDraft(channel, snapshot);
  assert.equal(draft.Points.length, 12);
  assert.deepEqual(draft.Points, saved.Points);
  assert.equal(singleFanError(draft, snapshot), null);
  const thirdPoint = draft.Points[2];
  assert.ok(thirdPoint);
  thirdPoint.Temperature = 21;
  assert.match(singleFanError(draft, snapshot) ?? '', /后一节点/);
  assert.equal(saved.Points[2]?.Temperature, 36);
});

test('explicit GPU control clears exclusion and switching back restores the channel safely', () => {
  const snapshot = createDemoSnapshot();
  const gpu = snapshot.Snapshot.Channels.find((c) => c.Group === 'GPU');
  assert.ok(gpu);
  const saved = {
    ...quietProfile(gpu, snapshot),
    Mode: 0 as const,
    Excluded: true,
    Points: [],
    Source: '',
  };
  snapshot.Profiles = [saved];
  const draft = singleFanDraft(gpu, snapshot);
  for (const mode of [1, 2] as const) {
    const included: typeof draft = { ...draft, ...controlChoice(draft, mode, gpu, snapshot) };
    assert.equal(singleFanError(included, snapshot), null);
    assert.equal(prepareSingleProfile(included).Mode, mode);
    assert.equal(included.Excluded, false);
    assert.deepEqual(controlChoice(included, 'exclude', gpu, snapshot), {
      Mode: 0,
      Excluded: true,
    });
    assert.deepEqual(controlChoice(included, 0, gpu, snapshot), { Mode: 0, Excluded: false });
  }
  assert.equal(saved.Excluded, true);
  assert.deepEqual(saved.Points, []);
});

test('review respects hardware range while preserving the original saved curve', () => {
  const snapshot = createDemoSnapshot();
  const gpu = snapshot.Snapshot.Channels.find((c) => c.Group === 'GPU');
  assert.ok(gpu);
  const profile = { ...quietProfile(gpu, snapshot), Minimum: 20, Manual: 20 };
  const original = structuredClone(profile);
  const visible = effectiveProfile(profile, { ...gpu, Minimum: 23, Maximum: 95 });
  assert.equal(visible.Minimum, 23);
  assert.equal(visible.Manual, 23);
  assert.equal(visible.Points.at(-1)?.Duty, 95);
  assert.deepEqual(profile, original);
});

test('opening a preset never substitutes a different saved fixed output or curve', () => {
  const snapshot = createDemoSnapshot();
  const gpu = snapshot.Snapshot.Channels.find((channel) => channel.Group === 'GPU');
  assert.ok(gpu);
  const saved = { ...quietProfile(gpu, snapshot), Mode: 1 as const, Manual: 64 };
  const active = { ...quietProfile(gpu, snapshot), Minimum: 40, RiseSeconds: 1, FallSeconds: 8 };
  snapshot.Profiles = [saved];
  snapshot.Snapshot.CoolingMode = '强冷';
  Object.assign(gpu, { Owned: true, Mode: 2, ActiveProfile: active });
  const draft = singleFanDraft(gpu, snapshot);
  assert.equal(draft.Mode, 2);
  assert.equal(draft.Minimum, 40);
  assert.deepEqual(draft.Points, active.Points);
  const first = draft.Points[0];
  assert.ok(first);
  first.Duty = 50;
  assert.notEqual(active.Points[0]?.Duty, 50);
  assert.equal(singleFanDraft(gpu, snapshot, 'saved').Manual, 64);
  assert.equal(saved.Manual, 64);
});

test('batch submission only touches changed fans, preserving active presets and saved custom curves', () => {
  const snapshot = createDemoSnapshot();
  const [a, b] = snapshot.Snapshot.Channels;
  assert.ok(a && b);
  snapshot.Snapshot.Channels = [a, b];
  for (const ch of [a, b]) {
    const base = quietProfile(ch, snapshot);
    snapshot.Profiles.push({ ...base, Mode: 1, Manual: 64 });
    Object.assign(ch, { Owned: true, Mode: 2, ActiveProfile: { ...base, Minimum: 52 } });
  }
  snapshot.Snapshot.CoolingMode = '强冷';
  const live = createPlanDraft(snapshot);
  assert.deepEqual(planChanges(live, snapshot), []);
  const first = live[0];
  assert.ok(first);
  first.profile.Minimum = 60;
  assert.deepEqual(
    planChanges(live, snapshot).map((p) => p.Id),
    [a.Id],
  );
  const saved = createPlanDraft(snapshot, 'saved');
  assert.deepEqual(
    planChanges(saved, snapshot).map((p) => p.Manual),
    [64, 64],
  );
  assert.ok(sameFanProfile(first.profile, structuredClone(first.profile)));
  assert.ok(!sameFanProfile(first.profile, singleFanDraft(a, snapshot)));
  first.included = false;
  assert.equal(planChanges(live, snapshot)[0]?.Excluded, true);
});

test('editing one channel ignores other saved but released controls and live presets', () => {
  const snapshot = createDemoSnapshot();
  const [a, b, c] = snapshot.Snapshot.Channels;
  assert.ok(a && b && c);
  const saved = { ...quietProfile(a, snapshot), Mode: 1 as const, Manual: 71 };
  snapshot.Profiles = [saved, { ...quietProfile(b, snapshot), Manual: 48 }];
  for (const channel of [b, c]) {
    Object.assign(channel, {
      Owned: true,
      ActiveProfile: { ...quietProfile(channel, snapshot), Minimum: 44 },
    });
  }
  const [inactive, live, other] = currentPlan(snapshot);
  assert.ok(inactive && live && other);
  assert.equal(inactive.included, false);
  assert.equal(inactive.profile.Manual, 71);
  assert.equal(live.profile.Minimum, 44);
  const edits = updatePlanEdits(new Map(), live, (entry) => ({
    ...entry,
    profile: { ...entry.profile, Minimum: 50 },
  }));
  assert.deepEqual(
    planChanges([...edits.values()], snapshot).map((p) => [p.Id, p.Minimum]),
    [[b.Id, 50]],
  );
  assert.equal(updatePlanEdits(edits, live, () => live).size, 0);
  const include = updatePlanEdits(new Map(), inactive, (entry) => ({ ...entry, included: true }));
  assert.deepEqual(
    planChanges([...include.values()], snapshot).map((p) => p.Id),
    [a.Id],
  );
  assert.equal(saved.Manual, 71);
});

test('home distinguishes excluded channels, unavailable temperatures and missing hardware', () => {
  const snapshot = createDemoSnapshot();
  const [cpu, , , gpu] = snapshot.Snapshot.Channels;
  const rec = snapshot.Recommendations[0];
  assert.ok(cpu && gpu && rec);
  snapshot.Snapshot.Channels = [gpu];
  snapshot.Profiles = [{ ...quietProfile(gpu, snapshot), Mode: 0, Excluded: true }];
  assert.equal(summarizeFans(snapshot).eligible, 0);
  assert.equal(channelAvailability(gpu, snapshot).excluded, true);
  snapshot.Snapshot.Channels = [cpu];
  snapshot.Snapshot.Administrator = false;
  Object.assign(rec, { Eligible: false, Reason: '等待有效 CPU 温度' });
  assert.equal(channelAvailability(cpu, snapshot).reason, '等待有效 CPU 温度');
  assert.equal(summarizeFans(snapshot).needsSetup, true);
  rec.Role = 'Unknown';
  assert.match(channelAvailability(cpu, snapshot).reason ?? '', /确认用途/);
  snapshot.Snapshot.Channels = [];
  assert.equal(summarizeFans(snapshot).eligible, 0);
  assert.equal(channelAvailability(undefined, snapshot).reason, '未检测到可控风扇');
});
