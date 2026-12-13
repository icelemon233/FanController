import {
  Activity,
  ChartSpline,
  Cpu,
  Fan,
  Gauge,
  Gpu,
  Leaf,
  PcCase,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
} from 'lucide-react';
import { Hub, HubLink } from '../../cinna/Hub.tsx';
import { useFanControl } from './FanControlProvider.tsx';
import { outputRange } from './editorDraft.ts';
import { FanInstrument } from './Instruments.tsx';
import {
  channelAvailability,
  channelName,
  coolingModeLabels,
  readSourceTemperature,
  readTemperature,
  readGpuHotspot,
  readGpuCore,
  rpmFor,
  profileFor,
  summarizeFans,
} from './model.ts';
import { plotLines, primaryChannel } from './timeline.ts';

const modes = [
  { value: '静音', key: 'quiet', icon: Leaf },
  { value: '均衡', key: 'auto', icon: Gauge },
  { value: '强冷', key: 'cool', icon: Snowflake },
] as const;
type Props = {
  dark: boolean;
  visible: boolean;
  onConfigure: (id?: string) => void;
  onDevices: () => void;
  onMonitor: () => void;
  onSetup: () => void;
};
export default function FanOverview({
  dark,
  visible,
  onConfigure,
  onDevices,
  onMonitor,
  onSetup,
}: Props) {
  const { state, controller } = useFanControl();
  const snapshot = state.snapshot;
  if (!snapshot) return null;
  const frame = snapshot.Snapshot;
  const { active, eligible, needsSetup, abnormal } = summarizeFans(snapshot);
  const main = primaryChannel(snapshot);
  const isGpu = main?.Group === 'GPU';
  const { excluded, reason } = channelAvailability(main, snapshot);
  const connected = state.connection.kind === 'ready';
  const busy = Boolean(state.busy);
  const waiting = snapshot.RecoveryPending === true;
  const available = connected && !waiting;
  const current = available && active ? frame.CoolingMode : null;
  const release = waiting || active > 0 || frame.Channels.some((c) => Boolean(c.Error));
  const canResume =
    !release && (frame.HasLastPlan || snapshot.Profiles.some((p) => p.Mode !== 0 && !p.Excluded));
  const mainRpm = main && available ? rpmFor(main, snapshot) : null;
  const target = available && main?.Owned && !main.Error ? main.Target : null;
  const cardId = isGpu && main.Id.startsWith('adlx/') ? main.Id : null;
  const temperature = !available
    ? null
    : cardId
      ? readSourceTemperature(frame, cardId + '/temperature')
      : isGpu
        ? readGpuCore(frame)
        : readTemperature(frame, 'CPU');
  const hotspot = cardId
    ? readSourceTemperature(frame, cardId + '/hotspot')
    : readGpuHotspot(frame);
  const other = available
    ? isGpu
      ? (readTemperature(frame, 'CPU') ?? hotspot)
      : (readGpuCore(frame) ?? readTemperature(frame, 'CPU'))
    : null;
  const showHotspot = isGpu && readTemperature(frame, 'CPU') === null;
  const otherName = showHotspot ? '热点' : !isGpu && readGpuCore(frame) !== null ? 'GPU' : 'CPU';
  const rows = state.timeline,
    at = rows.at(-1)?.at ?? 0;
  const group = otherName === 'CPU' ? 'cpu' : otherName === 'GPU' ? 'gpu' : 'hotspot';
  const trend = plotLines(
    rows,
    rows.map((r) => r[group]),
    at - 60000,
    at,
    110,
  );
  const profile = main?.Owned ? main.ActiveProfile : null;
  // Preserve the user's own curve while changing just the manual setting.
  const custom = main ? profileFor(main, snapshot, 'saved') : undefined;
  const bounds = custom ? outputRange(custom, main) : { floor: 20, ceiling: 100, fixed: 50 };
  const blocked =
    !main ||
    !custom ||
    !available ||
    !!reason ||
    !!main.Error ||
    !!custom.Excluded ||
    /保护|满速温度/.test(main.Status) ||
    Math.ceil(bounds.floor) >= Math.floor(bounds.ceiling);
  const applyManual = (value: number) => {
    if (
      blocked ||
      busy ||
      !custom ||
      !Number.isFinite(value) ||
      value < bounds.floor ||
      value > bounds.ceiling
    )
      return Promise.resolve(false);
    return controller.applyProfile({ ...custom, Mode: 1, Manual: value });
  };
  const points = profile?.Mode === 2 ? profile.Points : [];
  const dots = points.map((pt) => ({
    x: Math.min(111, Math.max(1, (111 * (pt.Temperature - 20)) / 90)),
    y: 37 - Math.max(profile?.Minimum ?? 0, pt.Duty) * 0.34,
  }));
  const status = !connected
    ? '读数暂停'
    : waiting
      ? '等待设备'
      : main?.Error
        ? '控制异常'
        : main?.Owned
          ? main.Status
          : excluded
            ? '已排除'
            : main
              ? '原设置'
              : '未检测到可控风扇';
  const values = frame.Channels.map((c) => (available ? rpmFor(c, snapshot) : null));
  const spinning = values.filter((n) => n !== null && n > 0).length;
  const primary = main ? channelName(main, snapshot) : '风扇控制';
  const edit = () => (main ? onConfigure(main.Id) : onDevices());
  const deviceCount = frame.Channels.length;
  const Icon = isGpu ? Gpu : Cpu;
  const cards = (
    <>
      <HubLink
        title="风扇调节"
        icon={<ChartSpline aria-hidden="true" />}
        value={target === null ? '—' : Math.round(target)}
        unit={target === null ? (excluded ? '已排除' : '未设目标') : isGpu ? '% 下限' : '% 输出'}
        testId="configure-channel"
        onClick={edit}
        chart={
          dots.length > 1 ? (
            <svg aria-hidden="true" viewBox="0 0 114 40">
              <polyline
                points={dots.map((p) => p.x + ',' + p.y).join(' ')}
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              />
              {dots.map((p, i) => (
                <circle
                  key={points[i]?.Temperature}
                  cx={p.x}
                  cy={p.y}
                  r="3"
                  fill="var(--cn-paper)"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
              ))}
            </svg>
          ) : null
        }
      />
      <HubLink
        title="设备管理"
        tone="violet"
        icon={<PcCase aria-hidden="true" />}
        value={available && values.some((n) => n !== null) ? spinning : '—'}
        unit={'/ ' + deviceCount + ' 组有转速'}
        testId="nav-devices"
        onClick={onDevices}
        chart={
          values.length > 0 ? (
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${Math.max(80, Math.min(values.length, 12) * 12)} 36`}
            >
              {frame.Channels.slice(0, 12).map((c, i) => {
                const v = values[i],
                  h = v ? Math.min(34, Math.max(3, (v / 2600) * 34)) : 0;
                return (
                  <g key={c.Id}>
                    <rect
                      x={2 + i * 12}
                      y="1"
                      width="8"
                      height="34"
                      rx="4"
                      fill="currentColor"
                      opacity=".13"
                    />
                    {h > 0 && (
                      <rect
                        x={2 + i * 12}
                        y={35 - h}
                        width="8"
                        height={h}
                        rx="4"
                        fill="currentColor"
                      />
                    )}
                  </g>
                );
              })}
            </svg>
          ) : null
        }
      />
      <HubLink
        title="运行监测"
        tone="warm"
        icon={<Activity aria-hidden="true" />}
        value={other === null ? '—' : Math.round(other)}
        unit={'°C ' + otherName}
        testId="nav-sensors"
        onClick={onMonitor}
        chart={
          trend && available ? (
            <svg aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">
              <path
                d={trend}
                stroke="currentColor"
                vectorEffect="non-scaling-stroke"
                strokeLinecap="round"
                fill="none"
                strokeWidth="1.9"
              />
            </svg>
          ) : null
        }
      />
    </>
  );
  return (
    <Hub
      label="散热概览"
      actions={cards}
      art={
        <FanInstrument
          key={[main?.Id, current, main?.Mode, bounds.floor, bounds.ceiling, blocked, visible].join(
            '/',
          )}
          gpu={isGpu}
          rpm={visible ? mainRpm : null}
          minimum={Math.ceil(bounds.floor)}
          maximum={Math.floor(bounds.ceiling)}
          initial={bounds.fixed}
          disabled={blocked || busy}
          onApply={applyManual}
          target={target}
          dark={dark}
          caption={
            !connected
              ? '读数暂停'
              : !main
                ? '等待设备'
                : main.Error
                  ? '控制异常'
                  : waiting
                    ? '恢复中'
                    : excluded
                      ? '已排除'
                      : '原设置'
          }
        />
      }
    >
      <div className="fan-heading">
        <Fan aria-hidden="true" />
        <h1 title={primary}>{primary}</h1>
        <span
          className="fan-condition"
          data-live={available && Boolean(main?.Owned) && !main?.Error}
        >
          {status}
        </span>
      </div>
      <div className="cn-value">
        {mainRpm === null ? '—' : Math.round(mainRpm).toLocaleString('en-US')}
        <small>RPM</small>
      </div>
      <div className="device-title">
        <Icon aria-hidden="true" />
        <span title={main?.Device}>{main?.Device || frame.Board || '等待设备信息'}</span>
        {temperature !== null && <b>{Math.round(temperature)}°C</b>}
      </div>
      <fieldset className="mode-switch" aria-label="散热模式">
        {modes.map(({ value, key, icon: ModeIcon }, i) => (
          <button
            type="button"
            key={key}
            className={`modekey key${i}`}
            data-testid={`mode-${key}`}
            aria-pressed={current === value}
            disabled={!available || busy || !eligible}
            onClick={() => {
              void controller.applyMode(value);
            }}
          >
            <span>
              <ModeIcon aria-hidden="true" />
              <b>{coolingModeLabels[value]}</b>
            </span>
            <i className="light" />
          </button>
        ))}
        <button
          type="button"
          className="modekey key3"
          data-testid="configure-plan"
          aria-pressed={current === '自定义'}
          disabled={busy || !main}
          onClick={edit}
        >
          <span>
            <SlidersHorizontal aria-hidden="true" />
            <b>自定义</b>
          </span>
          <i className="light" />
        </button>
      </fieldset>
      <div className="quick">
        <span>
          <ShieldCheck aria-hidden="true" />
          {!connected ? '状态未确认' : `已接管 ${active} / ${deviceCount} 组`}
        </span>
        {excluded && available && !release ? (
          <button
            className="cn-plain"
            type="button"
            data-testid="edit-excluded"
            disabled={busy}
            onClick={edit}
          >
            <SlidersHorizontal aria-hidden="true" />
            重新设置
          </button>
        ) : canResume && main ? (
          <button
            className="cn-plain"
            data-testid="resume-saved"
            type="button"
            disabled={busy || !connected}
            onClick={() => void controller.resumeSaved()}
          >
            应用已保存方案
          </button>
        ) : release ? (
          <button
            className="cn-plain"
            type="button"
            data-testid="release-all"
            disabled={busy || !connected}
            onClick={() => void controller.release()}
          >
            <RotateCcw aria-hidden="true" />
            {waiting ? '取消恢复' : '恢复原设置'}
          </button>
        ) : needsSetup ? (
          <button
            className="cn-plain"
            type="button"
            disabled={busy || !connected}
            data-testid="enable-motherboard"
            onClick={onSetup}
          >
            主板访问
          </button>
        ) : null}
      </div>
      {available && !eligible && !release && !excluded && (
        <div className="fan-limited">
          {abnormal.length
            ? '请检查异常通道'
            : main
              ? reason
              : needsSetup
                ? '主板通道尚不可用'
                : '可在设备管理中重新检测'}
        </div>
      )}
    </Hub>
  );
}
