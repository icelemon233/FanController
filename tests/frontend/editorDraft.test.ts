import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSnapshot } from '../../src/features/fans/api/demoData.ts';
import { quietProfile } from '../../src/features/fans/coolingPlan.ts';
import {
  controlChoice,
  effectiveProfile,
  prepareSingleProfile,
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
