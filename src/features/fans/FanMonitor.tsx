import { Empty } from 'antd';
import { useId, useState, type PointerEvent } from 'react';
import { SwitchRow } from '../../cinna/Hub.tsx';
import { useFanControl } from './FanControlProvider.tsx';
import FanSensors from './FanSensors.tsx';
import { channelName, rpmFor, type Snapshot } from './model.ts';
import {
  type HistoryCursor,
  type MonitorRange,
  monitorWindow,
  resizeCursor,
  peakValue,
  plotLines,
  rpmSeries,
  type Sample,
} from './timeline.ts';

const tabs = [
  ['speeds', '转速对比'],
  ['thermal', '温度趋势'],
  ['events', '调节记录'],
  ['sensors', '全部传感器'],
] as const;
const fmt = (n: number | null | undefined, suffix = '') =>
  n == null ? '—' : Math.round(n).toLocaleString('en-US') + suffix;
const clock = (t: number) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
function Trace({
  samples,
  values,
  max,
  start,
  end,
}: {
  samples: readonly Sample[];
  values: (number | null)[];
  max: number;
  start: number;
  end: number;
}) {
  const id = useId();
  const d = plotLines(samples, values, start, end, max);
  return (
    <svg className="fan-trace" aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".22" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".025" />
        </linearGradient>
      </defs>
      {[0, 250, 500, 750, 1000].map((x) => (
        <path
          key={x}
          d={`M${x} 0v100`}
          stroke="var(--cn-rule)"
          strokeDasharray="3 4"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {d.split(/(?=M)/).map((line) => {
        const matches = [...line.matchAll(/[ML]([\d.]+)/g)];
        const left = matches[0]?.[1],
          right = matches.at(-1)?.[1];
        if (!left || !right || right === left) return null;
        return <path key={line} d={line + ' V100 H' + left + 'Z'} fill={'url(#' + id + ')'} />;
      })}
      <path
        fill="none"
        d={d}
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
function Graphs({
  snapshot,
  timeline,
  thermal,
  ready,
  range,
  cursor,
  onRange,
  onCursor,
}: {
  range: MonitorRange;
  cursor: HistoryCursor | null;
  onRange: (value: MonitorRange) => void;
  onCursor: (cursor: HistoryCursor | null) => void;
  snapshot: Snapshot;
  timeline: readonly Sample[];
  thermal: boolean;
  ready: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const view = monitorWindow(timeline, range, cursor, hover);
  if (!view) return <Empty description="等待有效读数" />;
  const { start, last, seconds, samples, at, selected, inspecting } = view;
  const pin = (time: number) => {
    setHover(null);
    onCursor({ timeline: cursor?.timeline ?? timeline, snapshot, at: time, end: last });
  };
  const positions = (ev: PointerEvent<HTMLDivElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
    if (ev.buttons === 1) pin(Math.round(start + fraction * seconds * 1000));
    else if (!cursor) setHover(fraction);
  };
  const channels = snapshot.Snapshot.Channels;
  const rows = thermal
    ? (
        [
          ['gpu', '显卡核心'],
          ['hotspot', '显卡热点'],
          ['cpu', '处理器'],
        ] as const
      ).map(([key, name]) => ({
        key,
        name,
        source: '',
        value: !ready && !inspecting ? null : selected?.[key],
        data: samples.map((s) => s[key]),
      }))
    : channels.map((c) => {
        const point = selected?.channels.get(c.Id);
        const source =
          !ready && !inspecting
            ? '未确认'
            : point?.owner === 'controller'
              ? 'FanController' +
                (point.target !== null
                  ? (c.Group === 'GPU' ? ' · 下限 ' : ' · ') + fmt(point.target, '%')
                  : '')
              : point?.owner === 'fault'
                ? '控制异常'
                : point?.owner === 'hardware'
                  ? c.Group === 'GPU'
                    ? '显卡驱动'
                    : '主板'
                  : '—';
        return {
          key: c.Id,
          name: channelName(c, snapshot),
          source,
          value: !ready && !inspecting ? null : inspecting ? point?.rpm : rpmFor(c, snapshot),
          data: rpmSeries(samples, c.Id),
        };
      });
  const max = thermal
    ? Math.max(110, ...rows.map((row) => peakValue(row.data) ?? 0))
    : Math.max(1000, ...rows.map((row) => Math.ceil((peakValue(row.data) ?? 0) / 500) * 500));
  // Zero RPM is a reading. A sensor absent from the entire window has no trace.
  const measured = rows.filter((row) => peakValue(row.data) !== null);
  const display = (row: (typeof rows)[number]) => (
    <div key={row.key} className="rpm-track">
      <div className="rpm-track-name">
        <b>{row.name}</b>
        {row.source && <small>{row.source}</small>}
      </div>
      <strong>{fmt(row.value)}</strong>
      <span>{fmt(peakValue(row.data))}</span>
      <div
        className="trace-area"
        onPointerMove={positions}
        onPointerDown={positions}
        onPointerLeave={() => setHover(null)}
      >
        <Trace samples={samples} values={row.data} max={max} start={start} end={last} />
        {inspecting && <i style={{ left: (100 * (at - start)) / (last - start) + '%' }} />}
      </div>
    </div>
  );
  if (!rows.length) return <Empty description="未检测到风扇通道" />;
  return (
    <section className="fan-traces">
      <div className="fan-traces-heading">
        <h2>{thermal ? '温度 · °C' : '转速 · RPM'}</h2>
        <SwitchRow
          label="监测时段"
          value={range}
          options={
            [
              ['1', '1 分钟'],
              ['5', '5 分钟'],
            ] as const
          }
          onChange={(v) => {
            setHover(null);
            onRange(v);
          }}
        />
      </div>
      {!measured.length ? (
        <div className="trace-empty">
          <Empty description={thermal ? '此时段没有温度读数' : '此时段没有转速读数'} />
          {cursor && (
            <button type="button" className="cn-plain" onClick={() => onCursor(null)}>
              返回最新
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="rpm-track header-track">
            <span>{thermal ? '传感器' : '风扇'}</span>
            <span>{inspecting ? clock(selected?.at ?? at) : ready ? '当前' : '已暂停'}</span>
            <span>峰值</span>
            <span>
              <span>{clock(start)}</span>
              <span>{clock(last)}</span>
            </span>
          </div>
          <div className="trace-list">{measured.map(display)}</div>
          <div className="time-selector">
            <span>{inspecting ? (selected ? clock(selected.at) : '该时刻无读数') : '回看'}</span>
            <input
              type="range"
              aria-label="历史采样时刻"
              aria-valuetext={selected ? clock(selected.at) : '无读数'}
              max={seconds}
              value={Math.round((at - start) / 1000)}
              onChange={(e) => {
                const v = Number(e.target.value);
                pin(start + 1000 * v);
              }}
            />
            <button
              className="cn-plain"
              type="button"
              disabled={!cursor}
              onClick={() => {
                setHover(null);
                onCursor(null);
              }}
            >
              最新
            </button>
          </div>
        </>
      )}
    </section>
  );
}
export default function FanMonitor() {
  const { state } = useFanControl();
  const [tab, setTab] = useState<(typeof tabs)[number][0]>('thermal');
  const [range, setRange] = useState<MonitorRange>('1');
  const [cursor, setCursor] = useState<HistoryCursor | null>(null);
  const snapshot = state.snapshot;
  if (!snapshot) return null;
  const events = snapshot.Snapshot.ControlEvents ?? [];
  return (
    <>
      <div className="monitor-tabs">
        <SwitchRow label="监测内容" options={tabs} value={tab} onChange={setTab} />
      </div>
      {tab === 'sensors' ? (
        <FanSensors />
      ) : tab === 'events' ? (
        <section className="fan-events">
          {events.length ? (
            events.map(({ time, message }) => (
              <div key={time + message}>
                <time dateTime={time}>
                  {new Date(time).toLocaleString('zh-CN', { hour12: false })}
                </time>
                <span>{message}</span>
              </div>
            ))
          ) : (
            <Empty description="暂无异常或恢复记录" />
          )}
        </section>
      ) : (
        <Graphs
          key={tab}
          snapshot={cursor?.snapshot ?? snapshot}
          cursor={cursor}
          range={range}
          onRange={(value) => {
            setRange(value);
            setCursor(resizeCursor(cursor, value));
          }}
          onCursor={setCursor}
          timeline={state.timeline}
          thermal={tab === 'thermal'}
          ready={state.connection.kind === 'ready'}
        />
      )}
    </>
  );
}
