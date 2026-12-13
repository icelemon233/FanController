import {
  type Channel,
  type CoolingMode,
  type FanProfile,
  type FanRole,
  profileFor,
  type ProfileSource,
  selectedProfile,
  readSourceTemperature,
  readTemperature,
  type Snapshot,
  validateProfile,
} from './model.ts';

export interface PlanEntry {
  profile: FanProfile;
  included: boolean;
}

export const roleLabels: Record<FanRole, string> = {
  CPU: 'CPU 散热风扇',
  Case: '机箱风扇',
  GPU: '显卡风扇',
  Pump: '水泵',
  Unknown: '待确认用途',
};

export function roleFor(
  channel: Channel,
  snapshot: Snapshot,
  source: ProfileSource = 'active',
): FanRole {
  if (channel.Group === 'GPU') return 'GPU';
  if (/pump|水泵/i.test(channel.Name)) return 'Pump';
  const role = selectedProfile(channel, snapshot, source)?.Role;
  if (role) return role;
  return snapshot.Recommendations.find((item) => item.Id === channel.Id)?.Role ?? 'Unknown';
}

// Keep the editable starting curve and browser demo on the same preset.
// CoolingPlanner.SetPreset is authoritative when the Windows worker is running.
const presets = {
  GPU: {
    静音: [[30, 52, 60, 72, 85], [25, 25, 36, 53, 100], 2, 15],
    均衡: [[30, 50, 60, 72, 85], [30, 35, 46, 65, 100], 1, 12],
    强冷: [[30, 50, 60, 72, 85], [40, 48, 60, 80, 100], 1, 8],
  },
  CPU: {
    静音: [[30, 50, 65, 75, 85], [40, 40, 55, 75, 100], 3, 20],
    均衡: [[30, 50, 65, 75, 85], [40, 47, 62, 82, 100], 2, 12],
    强冷: [[30, 50, 65, 75, 85], [50, 60, 75, 90, 100], 1, 8],
  },
  Case: {
    静音: [[30, 55, 65, 75, 85], [30, 30, 45, 65, 100], 5, 30],
    均衡: [[30, 55, 65, 75, 85], [30, 40, 55, 75, 100], 2, 12],
    强冷: [[30, 55, 65, 75, 85], [45, 55, 70, 90, 100], 1, 8],
  },
} as const;

export function presetResponse(role: FanRole, mode: CoolingMode) {
  const [degrees, duties, RiseSeconds, FallSeconds] =
    presets[role === 'GPU' || role === 'CPU' ? role : 'Case'][mode];
  return {
    Minimum: duties[0],
    RiseSeconds,
    FallSeconds,
    Points: degrees.map((Temperature, index) => ({ Temperature, Duty: duties[index] ?? 100 })),
  };
}

// These are editable starting curves, not manufacturer-certified settings or RPM targets.
export function quietProfile(
  channel: Channel,
  snapshot: Snapshot,
  role = roleFor(channel, snapshot),
): FanProfile {
  const profile = profileFor(channel, snapshot);
  const quiet = presetResponse(role, '静音');
  return {
    ...profile,
    // Loading a curve must not change an independently calibrated floor.
    Points: quiet.Points,
    RiseSeconds: quiet.RiseSeconds,
    FallSeconds: quiet.FallSeconds,
    Role: role,
    Mode: 2,
    Excluded: false,
    Source:
      role === 'GPU'
        ? 'group/gpu'
        : role === 'Case' && readTemperature(snapshot.Snapshot, 'GPU') !== null
          ? 'group/mix'
          : 'group/cpu',
  };
}

export function createPlanDraft(snapshot: Snapshot, source: ProfileSource = 'active'): PlanEntry[] {
  return snapshot.Snapshot.Channels.map((channel) => {
    const role = roleFor(channel, snapshot, source);
    const saved = selectedProfile(channel, snapshot, source);
    const profile = saved
      ? { ...profileFor(channel, snapshot, source), Role: role }
      : quietProfile(channel, snapshot, role);
    const known = role === 'CPU' || role === 'Case' || role === 'GPU';
    return {
      profile,
      included:
        known &&
        (saved
          ? saved.Mode !== 0 && !saved.Excluded
          : channel.Owned ||
            (role !== 'GPU' &&
              !channel.Error &&
              readTemperature(snapshot.Snapshot, 'CPU') !== null)),
    };
  });
}

export function sourceLabel(source: string, snapshot: Snapshot): string {
  if (source === 'group/cpu') return 'CPU 最高温度';
  if (source === 'group/gpu') return 'GPU 温度（优先核心）';
  if (source === 'group/mix') return 'CPU / GPU 较高温度';
  const sensor = snapshot.Snapshot.Sensors.find((item) => item.Id === source);
  return sensor ? `${sensor.Device} · ${sensor.Name}` : '温度来源已失效';
}

export function curveLabel(profile: FanProfile): string {
  if (profile.Mode === 0) return '恢复原设置';
  if (profile.Mode === 1) return `固定输出 ${Math.max(profile.Minimum, profile.Manual)}%`;
  return profile.Points.map(
    (point) => `${point.Temperature}°C → ${Math.max(profile.Minimum, point.Duty)}%`,
  ).join(' · ');
}

export function planProfiles(entries: PlanEntry[]): FanProfile[] {
  return entries.map(({ profile, included }) => ({
    ...structuredClone(profile),
    Mode: included ? profile.Mode : 0,
    Excluded: !included,
  }));
}

export function planError(entries: PlanEntry[], snapshot: Snapshot): string | null {
  if (!entries.length) return '未检测到可配置的风扇';
  if (
    entries.length > 64 ||
    new Set(entries.map((entry) => entry.profile.Id)).size !== entries.length
  )
    return '通道数量过多或存在重复，请重新检测';
  for (const entry of entries) {
    const channel = snapshot.Snapshot.Channels.find((item) => item.Id === entry.profile.Id);
    if (!channel) return '风扇通道已变化，请关闭后重新配置方案';
    const profile = {
      ...entry.profile,
      Mode: entry.included ? entry.profile.Mode : 0,
    } as FanProfile;
    const invalid = validateProfile(profile);
    if (invalid) return `${profile.Name}：${invalid}`;
    if (!entry.included || profile.Mode === 0) continue;
    if (
      !profile.Role ||
      profile.Role === 'Unknown' ||
      profile.Role === 'Pump' ||
      /pump|水泵/i.test(channel.Name)
    )
      return `${profile.Name}：请先确认风扇用途，水泵保留原设置`;
    if (channel.Error) return `${profile.Name}：存在控制异常，请先恢复原设置`;
    if (readTemperature(snapshot.Snapshot, channel.Group === 'GPU' ? 'GPU' : 'CPU') === null)
      return `${profile.Name}：缺少必要温度`;
    if (profile.Mode === 2 && readSourceTemperature(snapshot.Snapshot, profile.Source) === null)
      return `${profile.Name}：所选温度来源不可用`;
  }
  return null;
}
