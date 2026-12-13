import { useEffect, useState } from 'react';
import { sourceLabel } from './coolingPlan.ts';
import { curvePreview } from './curveGeometry.ts';
import { outputRange } from './editorDraft.ts';
import { type Channel, dateValue, readSourceTemperature, rpmFor, type Snapshot } from './model.ts';

type Sample = { time: number; rpm: number | null };

function RpmTrend({ time, rpm }: { time: number; rpm: number | null }) {
  const [samples, setSamples] = useState<Sample[]>([]);
  useEffect(() => {
    if (!Number.isFinite(time)) return;
    setSamples((previous) =>
      [...previous.filter((s) => s.time < time && time - s.time < 60000), { time, rpm }].slice(
        -120,
      ),
    );
  }, [time, rpm]);
  const max = Math.max(500, Math.ceil(Math.max(...samples.map((s) => s.rpm ?? 0)) / 500) * 500);
  const path = samples
    .map((s, i) => {
      if (s.rpm === null) return '';
      const prev = samples[i - 1];
      const join = prev && prev.rpm !== null && s.time - prev.time <= 3000;
      return `${join ? 'L' : 'M'}${600 - (time - s.time) / 100},${140 - (s.rpm / max) * 140}`;
    })
    .join(' ');
  return (
    <div className="monitor-chart">
      <div className="monitor-heading">
        实测转速 <span>RPM</span>
      </div>
      <div className="monitor-plot">
        <span className="plot-top">{max}</span>
        <span className="plot-base">0</span>
        <svg
          viewBox="0 0 600 140"
          preserveAspectRatio="none"
          aria-label="最近一分钟的转速"
          role="img"
        >
          <path
            d={path}
            fill="none"
            stroke="var(--fd-success)"
            strokeWidth="2.5"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {rpm !== null && (
          <span className="rpm-point" style={{ bottom: `${Math.min(100, (rpm / max) * 100)}%` }} />
        )}
      </div>
      <div className="monitor-axis">
        <span>60 秒前</span>
        <span>30 秒前</span>
        <span>现在</span>
      </div>
    </div>
  );
}

export default function SingleFanMonitor({
  channel,
  snapshot,
  connected,
}: {
  channel: Channel;
  snapshot: Snapshot;
  connected: boolean;
}) {
  const profile = channel.Owned ? channel.ActiveProfile : null;
  const rpm = connected ? rpmFor(channel, snapshot) : null;
  const target = connected && channel.Owned ? channel.Target : null;
  const source = profile?.Mode === 2;
  const temp =
    connected && source ? readSourceTemperature(snapshot.Snapshot, profile.Source) : null;
  const { floor, ceiling } = profile ? outputRange(profile, channel) : { floor: 0, ceiling: 100 };
  const curve = source ? curvePreview(profile.Points, floor, ceiling) : [];
  const x = (temperature: number) => Math.min(100, Math.max(0, ((temperature - 20) / 90) * 100));
  const path = curve.map((p, i) => `${i ? 'L' : 'M'}${x(p.Temperature)},${100 - p.Duty}`).join(' ');
  const status = !connected
    ? '读数已暂停'
    : channel.Error
      ? '控制异常'
      : channel.Owned
        ? channel.Status
        : '原设置';
  return (
    <section className="single-monitor" aria-label="风扇运行状态">
      <div className="monitor-readings">
        <span
          className={channel.Owned && connected ? 'fan-status' : undefined}
          data-warning={Boolean(channel.Error || channel.Status.includes('保护'))}
        >
          {status}
        </span>
        <div className="monitor-rpm">
          {rpm === null ? '—' : Math.round(rpm).toLocaleString()} <span>RPM</span>
        </div>
        {target !== null && (
          <div className="monitor-target">
            目标输出 <strong>{target}%</strong>
          </div>
        )}
        {profile && (
          <div className="monitor-target">
            最低输出 <strong>{floor}%</strong>
          </div>
        )}
      </div>
      {source && path ? (
        <div className="monitor-chart">
          <div className="monitor-heading">
            {connected ? '已应用曲线' : '上次曲线'}{' '}
            <span>
              {sourceLabel(profile.Source, snapshot)}
              {temp !== null ? ` · ${Math.round(temp)}°C` : ''}
            </span>
          </div>
          <div className="monitor-plot">
            <span className="plot-top">100%</span>
            <span className="plot-base">0%</span>
            <svg
              role="img"
              aria-label="温度与风扇输出曲线"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <path d={`${path} L100,100 L0,100 Z`} fill="var(--fd-primary-bg)" opacity=".55" />
              <path
                d={path}
                stroke="var(--fd-primary)"
                fill="none"
                vectorEffect="non-scaling-stroke"
                strokeWidth="2.5"
              />
            </svg>
            {profile.Points.map((p) => (
              <span
                key={p.Temperature}
                className="curve-point"
                style={{
                  left: `${x(p.Temperature)}%`,
                  bottom: `${Math.min(ceiling, Math.max(floor, p.Duty))}%`,
                }}
              />
            ))}
            {temp !== null && (
              <span className="temperature-guide" style={{ left: `${x(temp)}%` }} />
            )}
          </div>
          <div className="monitor-axis">
            {[20, 35, 50, 65, 80, 95, 110].map((t) => (
              <span key={t}>{t}°</span>
            ))}
          </div>
        </div>
      ) : (
        <RpmTrend time={dateValue(snapshot.Snapshot.Time)} rpm={rpm} />
      )}
    </section>
  );
}
