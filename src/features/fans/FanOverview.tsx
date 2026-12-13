import { Button, Card, Space, Typography } from 'antd';
import {
  Cpu,
  Fan,
  Gauge,
  Gpu,
  Leaf,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
} from 'lucide-react';
import { useState } from 'react';
import { useFanControl } from './FanControlProvider.tsx';
import FanTable from './FanTable.tsx';
import {
  type CoolingMode,
  channelName,
  coolingModeLabels,
  gpuName,
  isCoolingMode,
  readTemperature,
  readSourceTemperature,
  readGpuHotspot,
  summarizeFans,
} from './model.ts';
import SingleFanMonitor from './SingleFanMonitor.tsx';
import MiniTrend from './TemperatureTrend.tsx';

const { Text, Title } = Typography;
const modes = [
  { value: '静音', key: 'quiet', icon: Leaf },
  { value: '均衡', key: 'auto', icon: Gauge },
  { value: '强冷', key: 'cool', icon: Snowflake },
] as const;

export default function FanOverview({
  onConfigure,
  onPlan,
  onHelp,
}: {
  onConfigure: (id: string) => void;
  onPlan: () => void;
  onHelp: () => void;
}) {
  const { state, controller } = useFanControl();
  const [pending, setPending] = useState<CoolingMode | null>(null);
  const snapshot = state.snapshot;
  if (!snapshot) return null;
  const { active, eligible } = summarizeFans(snapshot);
  const frame = snapshot.Snapshot;
  const only = frame.Channels.length === 1 ? frame.Channels[0] : null;
  const singleName = only ? channelName(only, snapshot) : null;
  const cpuValue = readTemperature(frame, 'CPU');
  const gpuValue = readTemperature(frame, 'GPU');
  const hotspotValue = readGpuHotspot(frame);
  const showHotspot =
    cpuValue === null &&
    hotspotValue !== null &&
    gpuValue !== null &&
    frame.Sensors.some(
      (sensor) =>
        sensor.Group === 'GPU' &&
        sensor.Kind === 'Temperature' &&
        !/hotspot|hot spot|热点|junction|memory|vram/i.test(sensor.Name) &&
        readSourceTemperature(frame, sensor.Id) !== null,
    );
  const groups = showHotspot ? (['GPU', 'hotspot'] as const) : (['CPU', 'GPU'] as const);
  const connected = state.connection.kind === 'ready';
  const busy = Boolean(state.busy);
  const current = connected && active ? frame.CoolingMode : null;
  const waiting = snapshot.RecoveryPending === true;
  const needsRelease = waiting || active > 0 || frame.Channels.some((item) => Boolean(item.Error));
  const canResume =
    !needsRelease &&
    (frame.HasLastPlan ||
      snapshot.Profiles.some((profile) => profile.Mode !== 0 && !profile.Excluded));
  const apply = async (mode: CoolingMode) => {
    if (pending || busy || !connected || !eligible) return;
    setPending(mode);
    try {
      await controller.applyMode(mode);
    } finally {
      setPending(null);
    }
  };
  return (
    <>
      <section className="overview-board" aria-label="散热控制与温度">
        <div className="mode-panel">
          <div className="mode-heading">
            <Title level={4}>散热模式</Title>
            <Button
              type="link"
              data-testid="configure-plan"
              icon={<SlidersHorizontal aria-hidden="true" />}
              disabled={busy || !frame.Channels.length}
              onClick={onPlan}
            >
              自定义方案
            </Button>
          </div>
          <div className="mode-choices">
            {modes.map(({ value, icon: Icon, key }) => (
              <Button
                key={value}
                data-testid={`mode-${key}`}
                icon={<Icon aria-hidden="true" />}
                type={current === value ? 'primary' : 'default'}
                aria-pressed={current === value}
                loading={pending === value}
                disabled={busy || !connected || !eligible}
                onClick={() => void apply(value)}
              >
                {coolingModeLabels[value]}
              </Button>
            ))}
          </div>
          <div className="mode-summary">
            <span role="status">
              {!connected
                ? '读数已暂停'
                : waiting
                  ? '等待设备就绪'
                  : active
                    ? `${isCoolingMode(current) ? coolingModeLabels[current] : current === '自定义' ? '自定义' : '调节中'} · 已接管 ${active} / ${frame.Channels.length} 组`
                    : !eligible
                      ? '没有可用的预设风扇'
                      : '使用原设置'}
            </span>
            {canResume ? (
              <Button
                type="text"
                size="small"
                data-testid="resume-saved"
                disabled={busy || !connected}
                loading={state.busy === 'resumeSaved'}
                onClick={() => controller.resumeSaved()}
              >
                应用已保存方案
              </Button>
            ) : (
              <Button
                type="text"
                size="small"
                data-testid="release-all"
                icon={<RotateCcw aria-hidden="true" />}
                disabled={busy || !connected || !needsRelease}
                loading={state.busy === 'release'}
                onClick={() => controller.release()}
              >
                {waiting ? '取消恢复' : '恢复原设置'}
              </Button>
            )}
          </div>
        </div>
        <div className="thermal-readings">
          {groups.map((group) => {
            const hotspot = group === 'hotspot';
            const value = connected
              ? hotspot
                ? hotspotValue
                : group === 'CPU'
                  ? cpuValue
                  : gpuValue
              : null;
            const cpu = group === 'CPU';
            const Icon = cpu ? Cpu : Gpu;
            const model = hotspot
              ? `与核心相差 ${Math.abs(Math.round((hotspotValue ?? 0) - (gpuValue ?? 0)))}°C`
              : (cpu ? frame.Cpu : gpuName(frame)) || '未识别设备';
            const level =
              value === null
                ? undefined
                : value >= (hotspot ? 105 : 90)
                  ? 'danger'
                  : value >= (hotspot ? 90 : 75)
                    ? 'warning'
                    : undefined;
            return (
              <div className="temperature-panel" key={group} data-group={group}>
                <div className="temperature-label">
                  <Icon aria-hidden="true" />
                  {hotspot ? 'GPU 热点' : showHotspot ? 'GPU 核心' : `${group} 温度`}
                  {level && <Text type={level}>{level === 'danger' ? '高温' : '较热'}</Text>}
                </div>
                <div className="stat-value-row">
                  <span className="temperature-value" data-level={level}>
                    {value === null ? '—' : Math.round(value)}
                    {value !== null && <span className="temperature-unit">°C</span>}
                  </span>
                  <MiniTrend
                    values={
                      value === null
                        ? []
                        : cpu
                          ? state.history.cpu
                          : hotspot
                            ? state.history.hotspot
                            : state.history.gpu
                    }
                    color="var(--trend-color)"
                  />
                </div>
                <Text type="secondary" className="stat-subtitle" title={model}>
                  {!connected ? '读数已过期' : value === null ? '暂无温度读数' : model}
                </Text>
              </div>
            );
          })}
        </div>
      </section>
      <Card className="fan-workbench">
        <div className="workbench-heading">
          <div className="fan-heading">
            <Fan aria-hidden="true" />
            <Title level={4} title={singleName ?? undefined}>
              {singleName || '风扇'}
            </Title>
            {!only && <Text type="secondary">{frame.Channels.length} 组</Text>}
          </div>
          <Space size={8}>
            <Button
              type="text"
              icon={<RotateCw aria-hidden="true" />}
              loading={state.busy === 'rescan'}
              disabled={busy || !connected}
              onClick={() => controller.rescan()}
            >
              重新检测
            </Button>
            {only && (
              <Button
                icon={<SlidersHorizontal aria-hidden="true" />}
                data-testid={`configure-${only.Id}`}
                aria-label={`调节${singleName}`}
                disabled={busy}
                onClick={() => onConfigure(only.Id)}
              >
                调节
              </Button>
            )}
          </Space>
        </div>
        {only ? (
          <SingleFanMonitor
            key={only.Id}
            snapshot={snapshot}
            channel={only}
            connected={connected}
          />
        ) : (
          <FanTable
            snapshot={snapshot}
            connected={connected}
            busy={busy}
            onConfigure={onConfigure}
          />
        )}
        <div className="workbench-footer">
          <Space size={8}>
            <ShieldCheck aria-hidden="true" />
            <Text type="secondary">高温保护优先于手动设置</Text>
          </Space>
          <Button type="link" size="small" onClick={onHelp}>
            查看规则
          </Button>
        </div>
      </Card>
    </>
  );
}
