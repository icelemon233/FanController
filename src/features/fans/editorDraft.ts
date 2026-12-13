import {
  createPlanDraft,
  type PlanEntry,
  planError,
  planProfiles,
  quietProfile,
  roleFor,
} from './coolingPlan.ts';
import {
  type Channel,
  type FanProfile,
  profileFor,
  type ProfileSource,
  selectedProfile,
  type Snapshot,
} from './model.ts';

export type ConfigurationRequest =
  | { kind: 'single'; channelId?: string; session: number }
  | { kind: 'plan'; session: number };

export function singleFanDraft(
  channel: Channel,
  snapshot: Snapshot,
  source: ProfileSource = 'active',
): FanProfile {
  const saved = selectedProfile(channel, snapshot, source);
  const profile = saved ? profileFor(channel, snapshot, source) : quietProfile(channel, snapshot);
  const Role = roleFor(channel, snapshot, source);
  if (profile.Excluded || Role === 'Unknown' || Role === 'Pump') profile.Mode = 0;
  return { ...profile, Role };
}

export function controlChoice(
  draft: FanProfile,
  choice: FanProfile['Mode'] | 'exclude',
  channel: Channel,
  snapshot: Snapshot,
): Partial<FanProfile> {
  if (choice === 'exclude') return { Mode: 0, Excluded: true };
  if (choice === 0 || draft.Role === 'Pump' || draft.Role === 'Unknown')
    return { Mode: 0, Excluded: false };
  const patch: Partial<FanProfile> = { Mode: choice, Excluded: false };
  if (choice === 2) {
    const defaults = quietProfile(channel, snapshot, draft.Role ?? 'Unknown');
    if (!draft.Source) patch.Source = defaults.Source;
    if (draft.Points.length < 2) patch.Points = defaults.Points;
  }
  return patch;
}

export function prepareSingleProfile(draft: FanProfile): FanProfile {
  const profile = structuredClone(draft);
  if (profile.Excluded) profile.Mode = 0;
  return profile;
}

export function singleFanError(draft: FanProfile, snapshot: Snapshot): string | null {
  const profile = prepareSingleProfile(draft);
  return planError([{ profile, included: profile.Mode !== 0 }], snapshot);
}

export function channelGroups(snapshot: Snapshot) {
  const groups = [...new Set(snapshot.Snapshot.Channels.map((channel) => channel.Group))];
  return groups
    .sort((a, b) => (a === 'GPU' ? -1 : b === 'GPU' ? 1 : a.localeCompare(b)))
    .map((group) => ({
      key: group,
      label: group === 'GPU' ? '显卡' : group,
      channels: snapshot.Snapshot.Channels.filter((channel) => channel.Group === group),
    }));
}

// Display the hardware-limited result separately from the user's saved parameters.
export function outputRange(profile: FanProfile, channel?: Channel) {
  const ceiling = channel?.Maximum ?? 100;
  const floor = Math.min(ceiling, Math.max(channel?.Minimum ?? 0, profile.Minimum));
  const fixed = Math.min(ceiling, Math.max(floor, profile.Manual));
  return { floor, ceiling, fixed };
}

export function effectiveProfile(profile: FanProfile, channel?: Channel): FanProfile {
  const { floor, ceiling, fixed } = outputRange(profile, channel);
  return {
    ...profile,
    Minimum: floor,
    Manual: fixed,
    Points: profile.Points.map((point) => ({
      ...point,
      Duty: Math.min(ceiling, Math.max(floor, point.Duty)),
    })),
  };
}

export function sameFanProfile(a: FanProfile, b: FanProfile): boolean {
  return (
    a.Id === b.Id &&
    a.Name === b.Name &&
    a.Mode === b.Mode &&
    a.Minimum === b.Minimum &&
    a.Manual === b.Manual &&
    a.Source === b.Source &&
    a.RpmId === b.RpmId &&
    Boolean(a.Excluded) === Boolean(b.Excluded) &&
    (a.Role ?? 'Unknown') === (b.Role ?? 'Unknown') &&
    (a.RiseSeconds ?? 0) === (b.RiseSeconds ?? 0) &&
    (a.FallSeconds ?? 0) === (b.FallSeconds ?? 0) &&
    a.Points.length === b.Points.length &&
    a.Points.every(
      (point, i) =>
        point.Temperature === b.Points[i]?.Temperature && point.Duty === b.Points[i]?.Duty,
    )
  );
}

// Keep saved parameters available for explicit opt-in. A saved curve alone is not ownership.
export function currentPlan(snapshot: Snapshot) {
  const owned = new Set(
    snapshot.Snapshot.Channels.filter((channel) => channel.Owned).map((channel) => channel.Id),
  );
  return createPlanDraft(snapshot).map((entry) => ({
    ...entry,
    included: entry.included && owned.has(entry.profile.Id),
  }));
}

export function updatePlanEdits(
  edits: ReadonlyMap<string, PlanEntry>,
  original: PlanEntry,
  change: (entry: PlanEntry) => PlanEntry,
) {
  const id = original.profile.Id;
  const next = new Map(edits);
  const entry = change(edits.get(id) ?? original);
  if (entry.included === original.included && sameFanProfile(entry.profile, original.profile))
    next.delete(id);
  else next.set(id, entry);
  return next;
}

// A batch may contain live presets on some channels and saved custom data on others.
// Never store a preset as a new custom curve just because a different row was edited.
export function planChanges(entries: PlanEntry[], snapshot: Snapshot): FanProfile[] {
  const channels = new Map(snapshot.Snapshot.Channels.map((channel) => [channel.Id, channel]));
  const changed = entries.filter(({ profile, included }) => {
    const channel = channels.get(profile.Id);
    if (!channel) return true; // planError must reject disappeared devices.
    const saved = selectedProfile(channel, snapshot);
    if (included) {
      if (!channel.Owned || !channel.ActiveProfile) return true;
      return !sameFanProfile(profile, singleFanDraft(channel, snapshot));
    }
    if (channel.Owned) return true;
    if (!saved) return profile.Excluded === true;
    if (!profile.Excluded && saved.Mode === 0 && !saved.Excluded) {
      return !sameFanProfile(profile, singleFanDraft(channel, snapshot));
    }
    return (
      !saved.Excluded ||
      !sameFanProfile(profile, {
        ...profileFor(channel, snapshot),
        Role: roleFor(channel, snapshot),
      })
    );
  });
  return planProfiles(changed);
}
