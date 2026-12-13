import { type Scheduler, systemScheduler } from '../../../platform/scheduler.ts';
import { planError } from '../coolingPlan.ts';
import {
  evaluateProfile,
  type FanProfile,
  isCoolingMode,
  coolingModeLabels,
  type Reply,
  readSourceTemperature,
  validateProfile,
} from '../model.ts';
import { createDemoSnapshot } from './demoData.ts';
import type { FanCommand, FanEvent, FanGateway } from './gateway.ts';

export function createDemoGateway(scheduler: Scheduler = systemScheduler): FanGateway {
  const demo = createDemoSnapshot(new Date(scheduler.now()).toISOString());
  const listeners = new Set<(event: FanEvent) => void>();
  const jobs = new Map<unknown, (error: Error) => void>();
  let polling = false;
  let disposed = false;
  let poll: unknown;
  const publish = () => {
    demo.Snapshot.Time = new Date(scheduler.now()).toISOString();
    for (const sensor of demo.Snapshot.Sensors) sensor.Time = demo.Snapshot.Time;
    for (const listener of listeners) listener(structuredClone(demo));
  };
  const tick = () => {
    if (disposed) return;
    publish();
    poll = scheduler.after(tick, 1000);
  };
  const apply = (profile: FanProfile, save = true) => {
    const channel = demo.Snapshot.Channels.find((item) => item.Id === profile.Id);
    if (!channel) throw new Error('未找到这组风扇，请重新检测');
    const error = validateProfile(profile);
    if (error) throw new Error(error);
    channel.Mode = profile.Excluded ? 0 : profile.Mode;
    channel.Owned = channel.Mode !== 0;
    channel.Target = channel.Owned
      ? Math.round(
          evaluateProfile(profile, readSourceTemperature(demo.Snapshot, profile.Source) ?? 90),
        )
      : null;
    channel.Status = channel.Owned ? (channel.Mode === 1 ? '固定输出' : '随温度调节') : '未接管';
    channel.ActiveProfile = channel.Owned ? structuredClone(profile) : null;
    if (save)
      demo.Profiles = [
        ...demo.Profiles.filter((item) => item.Id !== profile.Id),
        structuredClone({ ...profile, Mode: channel.Mode }),
      ];
    const recommendation = demo.Recommendations.find((item) => item.Id === profile.Id);
    if (recommendation) {
      recommendation.Role = profile.Role ?? recommendation.Role;
      recommendation.Eligible =
        !profile.Excluded && ['CPU', 'Case', 'GPU'].includes(recommendation.Role);
      recommendation.Reason = profile.Excluded ? '已排除出调节方案' : null;
    }
  };
  const execute = (command: FanCommand): Reply => {
    const reply: Reply = { Type: 'reply', Id: 'demo', Success: true, Message: '' };
    switch (command.Action) {
      case 'ready':
      case 'reconnect':
        if (!polling) {
          polling = true;
          poll = scheduler.after(tick, 1000);
        }
        break;
      case 'smart': {
        if (!isCoolingMode(command.Mode)) throw new Error('风扇模式无效，请重新选择。');
        let count = 0;
        for (const channel of demo.Snapshot.Channels) {
          const recommendation = demo.Recommendations.find((item) => item.Id === channel.Id);
          if (!recommendation?.Eligible) continue;
          const saved = demo.Profiles.find((item) => item.Id === channel.Id);
          const gpu = recommendation.Role === 'GPU';
          const cpu = recommendation.Role === 'CPU';
          const quiet = command.Mode === '静音';
          const cool = command.Mode === '强冷';
          const degrees = gpu
            ? [30, 50, 60, 72, 85]
            : cpu
              ? [30, 50, 65, 75, 85]
              : [30, 55, 65, 75, 85];
          const duties = gpu
            ? quiet
              ? [25, 27, 36, 53, 100]
              : cool
                ? [40, 48, 60, 80, 100]
                : [30, 35, 46, 65, 100]
            : cpu
              ? quiet
                ? [40, 40, 55, 75, 100]
                : cool
                  ? [50, 60, 75, 90, 100]
                  : [40, 47, 62, 82, 100]
              : quiet
                ? [30, 30, 45, 65, 100]
                : cool
                  ? [45, 55, 70, 90, 100]
                  : [30, 40, 55, 75, 100];
          apply(
            {
              Id: channel.Id,
              Name: saved?.Name ?? channel.Name,
              Mode: 2,
              Source: recommendation.Source,
              RpmId: saved?.RpmId ?? channel.DefaultRpmId,
              Minimum: Math.max(duties[0] ?? 30, saved?.Minimum ?? (gpu ? 25 : 30)),
              Manual: saved?.Manual ?? 50,
              Role: recommendation.Role,
              RiseSeconds: cool ? 1 : quiet ? (gpu ? 2 : cpu ? 3 : 5) : gpu ? 1 : 2,
              FallSeconds: cool ? 8 : quiet ? (gpu ? 15 : cpu ? 20 : 30) : 12,
              Points: degrees.map((Temperature, i) => ({ Temperature, Duty: duties[i] ?? 100 })),
            },
            false,
          );
          count++;
        }
        demo.Snapshot.CoolingMode = count > 0 ? command.Mode : null;
        reply.Success = count > 0;
        reply.Message =
          count > 0
            ? `已将 ${count} 组风扇设为${coolingModeLabels[command.Mode]}模式`
            : '没有可自动调节的风扇，请查看设备状态。';
        reply.Applied = count;
        break;
      }
      case 'resumeSaved':
      case 'plan': {
        if (
          command.Action === 'resumeSaved' &&
          demo.Snapshot.Channels.some((channel) => channel.Owned)
        )
          throw new Error('已有风扇正在调节。要修改当前设置，请打开配置方案。');
        const profiles =
          command.Action === 'plan'
            ? command.Profiles
            : demo.Profiles.filter((profile) => profile.Mode !== 0 && !profile.Excluded);
        if (profiles.some((profile) => profile.Mode !== 0 && profile.Excluded))
          throw new Error('已排除的风扇不能接管，请重新预览方案。');
        if (
          !profiles.length ||
          profiles.length > 64 ||
          new Set(profiles.map((profile) => profile.Id)).size !== profiles.length
        )
          throw new Error('方案中没有风扇或通道重复，请重新配置。');
        const error = planError(
          profiles.map((profile) => ({ profile, included: profile.Mode !== 0 })),
          demo,
        );
        if (error) throw new Error(error);
        for (const profile of profiles) apply(profile);
        demo.Snapshot.CoolingMode = demo.Snapshot.Channels.some((channel) => channel.Owned)
          ? '自定义'
          : null;
        const controlled = profiles.filter((profile) => profile.Mode !== 0).length;
        reply.Message = `已调节 ${controlled} 组风扇`;
        reply.Applied = profiles.length;
        break;
      }
      case 'rescan':
        reply.Message = '演示设备检测完成';
        break;
      case 'release':
        for (const channel of demo.Snapshot.Channels)
          Object.assign(channel, {
            Owned: false,
            Target: null,
            Mode: 0,
            Status: '未接管',
            ActiveProfile: null,
          });
        demo.Snapshot.CoolingMode = null;
        reply.Message = '已恢复风扇原设置';
        break;
      case 'apply':
        apply(command.Profile);
        demo.Snapshot.CoolingMode = demo.Snapshot.Channels.some((channel) => channel.Owned)
          ? '自定义'
          : null;
        reply.Message = '设置已应用';
        break;
      case 'enableMotherboard':
        reply.Message = '演示模式使用模拟风扇，无需安装硬件组件';
        break;
      default:
        throw new Error('不支持此风扇操作。');
    }
    publish();
    return reply;
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    request(command) {
      if (disposed) return Promise.reject(new Error('演示连接已关闭。'));
      return new Promise((resolve, reject) => {
        const timer = scheduler.after(() => {
          jobs.delete(timer);
          try {
            resolve(execute(command));
          } catch (error) {
            reject(error);
          }
        }, 180);
        jobs.set(timer, reject);
      });
    },
    dispose() {
      disposed = true;
      scheduler.cancel(poll);
      for (const [timer, reject] of jobs) {
        scheduler.cancel(timer);
        reject(new Error('演示连接已关闭。'));
      }
      jobs.clear();
      listeners.clear();
    },
  };
}
