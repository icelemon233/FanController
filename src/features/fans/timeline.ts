import {
  type Channel,
  type Snapshot,
  dateValue,
  readGpuHotspot,
  readGpuCore,
  readTemperature,
  rpmFor,
} from './model.ts';

export interface FanReading {
  rpm: number | null;
  target: number | null;
  source: string | null;
  owner: 'controller' | 'hardware' | 'fault';
  status: string;
}
export interface Sample {
  at: number;
  cpu: number | null;
  gpu: number | null;
  hotspot: number | null;
  channels: ReadonlyMap<string, FanReading>;
}
export const retentionMs = 5 * 60 * 1000;
const validTarget = (c: Channel) =>
  c.Owned &&
  !c.Error &&
  c.Target !== null &&
  Number.isFinite(c.Target) &&
  c.Target >= 0 &&
  c.Target <= 100
    ? c.Target
    : null;
export function sampleFrame(snapshot: Snapshot): Sample {
  const frame = snapshot.Snapshot;
  return {
    at: dateValue(frame.Time),
    cpu: readTemperature(frame, 'CPU'),
    gpu: readGpuCore(frame),
    hotspot: readGpuHotspot(frame),
    channels: new Map(
      frame.Channels.map((ch) => [
        ch.Id,
        {
          rpm: rpmFor(ch, snapshot),
          target: validTarget(ch),
          source: ch.Owned ? (ch.ActiveProfile?.Source ?? null) : null,
          owner: ch.Error ? 'fault' : ch.Owned ? 'controller' : 'hardware',
          status: ch.Error ?? ch.Status,
        },
      ]),
    ),
  };
}
export function appendSample(current: readonly Sample[], snapshot: Snapshot): readonly Sample[] {
  const at = dateValue(snapshot.Snapshot.Time);
  if (!Number.isFinite(at)) return current;
  const last = current.at(-1);
  if (last && last.at > at && last.at - at < 6000) return current;
  // A clock reset starts a new trace. Back-to-back commands share a timestamp on some bridges.
  const trimmed =
    last && last.at - at >= 6000
      ? []
      : current.filter((row) => row.at >= at - retentionMs && row.at < at).slice(-359);
  return [...trimmed, sampleFrame(snapshot)];
}
export type MonitorRange = '1' | '5';

export interface HistoryCursor {
  timeline: readonly Sample[];
  snapshot: Snapshot;
  at: number;
  end: number;
}

export function resizeCursor(cursor: HistoryCursor | null, range: MonitorRange) {
  if (!cursor) return null;
  return {
    ...cursor,
    end: Math.min(cursor.timeline.at(-1)?.at ?? cursor.end, cursor.at + Number(range) * 60000),
  };
}

// Keep one immutable buffer for the cursor. The controller continues appending to its own buffer.
export function monitorWindow(
  timeline: readonly Sample[],
  range: MonitorRange,
  cursor: HistoryCursor | null,
  hover: number | null,
) {
  const history = cursor?.timeline ?? timeline;
  const newest = history.at(-1)?.at;
  if (newest === undefined) return null;
  const seconds = Number(range) * 60;
  const duration = seconds * 1000;
  const last = cursor?.end ?? newest;
  const start = last - duration;
  const samples = history.filter((s) => s.at >= start && s.at <= last);
  const at = cursor?.at ?? (hover === null ? last : start + hover * duration);
  return {
    start,
    last,
    seconds,
    samples,
    at,
    inspecting: cursor !== null || hover !== null,
    selected: nearestSample(samples, at),
  };
}

export function primaryChannel(snapshot: Snapshot): Channel | undefined {
  const list = snapshot.Snapshot.Channels;
  return (
    list.find((c) => c.Owned && c.Group === 'GPU') ??
    list.find((c) => c.Owned) ??
    list.find((c) => c.Group === 'GPU') ??
    list.find((c) => snapshot.Recommendations.some((r) => r.Id === c.Id && r.Eligible)) ??
    list[0]
  );
}
export function rpmSeries(samples: readonly Sample[], id: string) {
  return samples.map((s) => s.channels.get(id)?.rpm ?? null);
}
export function peakValue(values: readonly (number | null)[]): number | null {
  const all = values.filter((v): v is number => v !== null && Number.isFinite(v));
  return all.length ? Math.max(...all) : null;
}
export function nearestSample(samples: readonly Sample[], time: number) {
  let nearest: Sample | undefined;
  for (const row of samples)
    if (!nearest || Math.abs(row.at - time) < Math.abs(nearest.at - time)) nearest = row;
  return nearest && Math.abs(nearest.at - time) <= 1900 ? nearest : undefined;
}
export function plotLines(
  samples: readonly Sample[],
  values: readonly (number | null)[],
  start: number,
  end: number,
  maximum: number,
) {
  const result: string[] = [];
  let last: number | undefined;
  for (const [i, sample] of samples.entries()) {
    const value = values[i];
    if (value == null || !Number.isFinite(value) || sample.at < start || sample.at > end) {
      last = undefined;
      continue;
    }
    const x = (1000 * (sample.at - start)) / Math.max(1, end - start),
      y = 96 - (92 * value) / Math.max(1, maximum);
    const cmd = last === undefined || sample.at - last > 3200 ? 'M' : 'L';
    // A short round-capped segment makes an isolated reading visible without joining gaps.
    result.push(cmd + x.toFixed(2) + ' ' + y.toFixed(2) + (cmd === 'M' ? 'h.01' : ''));
    last = sample.at;
  }
  return result.join(' ');
}
