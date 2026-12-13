import { planError, quietProfile, roleFor } from './coolingPlan.ts';
import { type Channel, type FanProfile, profileFor, type Snapshot } from './model.ts';

export type ConfigurationRequest =
  | { kind: 'single'; channelId?: string; session: number }
  | { kind: 'plan'; session: number };

export function singleFanDraft(channel: Channel, snapshot: Snapshot): FanProfile {
  const saved =
    (channel.Owned && channel.ActiveProfile) ||
    snapshot.Profiles.find((item) => item.Id === channel.Id);
  const profile = saved ? profileFor(channel, snapshot) : quietProfile(channel, snapshot);
  const Role = roleFor(channel, snapshot);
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
