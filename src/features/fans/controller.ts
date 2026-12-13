import { appendSample, type Sample } from './timeline.ts';
import type { ChoicePreference } from '../../platform/preferences.ts';
import { type Scheduler, systemScheduler } from '../../platform/scheduler.ts';
import type { FanCommand, FanEvent, FanGateway } from './api/gateway.ts';
import {
  type CoolingMode,
  dateValue,
  type FanProfile,
  isCoolingMode,
  readGpuHotspot,
  readTemperature,
  type Snapshot,
  validateProfile,
} from './model.ts';

export type FanOperation = Exclude<FanCommand['Action'], 'ready' | 'reconnect'>;
export type ConnectionState =
  | { kind: 'connecting' | 'reconnecting' | 'ready' | 'stale' }
  | { kind: 'failed'; message: string };
export interface FanState {
  connection: ConnectionState;
  snapshot?: Snapshot;
  history: { cpu: (number | null)[]; gpu: (number | null)[]; hotspot: (number | null)[] };
  timeline: readonly Sample[];
  selectedMode: CoolingMode;
  resumeOnStartup: boolean;
  busy: FanOperation | null;
}
export type StartupPlan = 'manual' | 'resume' | 'last';
const recoveryDelays = [2000, 8000, 30000] as const;
export interface Feedback {
  type: 'success' | 'warning' | 'error' | 'info';
  message: string;
  notice?: boolean;
}

export function createFanController(
  createGateway: () => Promise<FanGateway>,
  preference: ChoicePreference<CoolingMode>,
  scheduler: Scheduler = systemScheduler,
  startupPreference?: ChoicePreference<StartupPlan>,
) {
  const loaded = preference.read();
  const startup = startupPreference?.read();
  let state: FanState = {
    connection: { kind: 'connecting' },
    history: { cpu: [], gpu: [], hotspot: [] },
    timeline: [],
    selectedMode: loaded.value,
    resumeOnStartup: !startup?.issue && (startup?.value === 'resume' || startup?.value === 'last'),
    busy: null,
  };
  let lastPlanOnly = startup?.value === 'last';
  let generation = 0;
  let running = false;
  let gateway: FanGateway | undefined;
  let unsubscribe: (() => void) | undefined;
  let monitor: unknown;
  let lastReceived = 0;
  let reconnectTask: Promise<void> | undefined;
  let attempts = 0;
  let retryAt = 0;
  let recoverable = true;
  let viewVisible = true;
  let viewState = state;
  const listeners = new Set<() => void>();
  const feedback = new Set<(event: Feedback) => void>();
  const publish = () => {
    if (viewState === state) return;
    viewState = state;
    for (const listener of listeners) listener();
  };
  const update = (patch: Partial<FanState>) => {
    state = { ...state, ...patch };
    // Keep validating telemetry and maintaining the 60-point history while hidden.
    // Publish connection transitions and commands immediately, but skip routine paints.
    if (!viewVisible && patch.snapshot && viewState.connection.kind === state.connection.kind)
      return;
    publish();
  };
  const checkFreshness = () => {
    if (
      scheduler.now() - lastReceived > 6000 &&
      state.connection.kind !== 'failed' &&
      state.connection.kind !== 'stale'
    ) {
      // Timers may resume before the first telemetry frame after system sleep.
      retryAt = Math.max(retryAt, scheduler.now() + 5000);
      update({ connection: { kind: 'stale' } });
    }
  };
  const report = (event: Feedback) => {
    for (const listener of feedback) listener(event);
  };
  const saveMode = (selectedMode: CoolingMode) => {
    update({ selectedMode });
    const issue = preference.write(selectedMode);
    if (issue) report({ type: 'warning', message: issue });
  };
  const synchronizeMode = () => {
    const mode = state.snapshot?.Snapshot.CoolingMode;
    if (isCoolingMode(mode) && state.busy !== 'smart' && state.selectedMode !== mode)
      update({ selectedMode: mode });
  };
  const receive = (event: FanEvent) => {
    if (event.Type === 'snapshot') {
      const now = scheduler.now();
      const timestamp = dateValue(event.Snapshot.Time);
      const fresh = now - timestamp <= 6000 && now - timestamp >= -1000;
      if (fresh) {
        attempts = 0;
        retryAt = now + 12000;
        recoverable = true;
      } else if (state.connection.kind !== 'stale') {
        retryAt = Math.max(retryAt, now + 5000);
      }
      lastReceived = Math.min(now, timestamp);
      update({
        connection: { kind: fresh ? 'ready' : 'stale' },
        snapshot: event,
        timeline: fresh ? appendSample(state.timeline, event) : state.timeline,
        history:
          fresh && event.Snapshot.Time !== state.snapshot?.Snapshot.Time
            ? {
                cpu: [...state.history.cpu, readTemperature(event.Snapshot, 'CPU')].slice(-60),
                gpu: [...state.history.gpu, readTemperature(event.Snapshot, 'GPU')].slice(-60),
                hotspot: [...state.history.hotspot, readGpuHotspot(event.Snapshot)].slice(-60),
              }
            : state.history,
      });
      synchronizeMode();
    } else if (event.Type === 'protocol-error' || event.Type === 'service-error') {
      recoverable = event.Type === 'service-error';
      if (recoverable) retryAt = scheduler.now() + (recoveryDelays[attempts] ?? Infinity);
      update({ connection: { kind: 'failed', message: event.Message } });
    } else report({ type: event.Success ? 'info' : 'error', message: event.Message, notice: true });
  };
  const stop = () => {
    running = false;
    generation++;
    scheduler.cancel(monitor);
    unsubscribe?.();
    unsubscribe = undefined;
    gateway?.dispose();
    gateway = undefined;
    reconnectTask = undefined;
    update({ busy: null, connection: { kind: 'connecting' } });
  };
  const start = async (handshake: 'ready' | 'reconnect' = 'ready') => {
    if (running) return;
    running = true;
    const current = ++generation;
    if (handshake === 'ready') attempts = 0;
    let handshaking = true;
    lastReceived = scheduler.now();
    retryAt = lastReceived + (recoveryDelays[attempts] ?? Infinity);
    recoverable = true;
    update({ connection: { kind: handshake === 'reconnect' ? 'reconnecting' : 'connecting' } });
    try {
      const client = await createGateway();
      if (!running || current !== generation) {
        client.dispose();
        return;
      }
      gateway = client;
      let firstFrame: Snapshot | undefined;
      unsubscribe = client.subscribe((event) => {
        if (current !== generation || !running) return;
        // The main process may still be restoring a saved plan after the first frame.
        // A ready-looking button would send a second command before the handshake ends.
        if (handshaking && event.Type === 'snapshot') firstFrame = event;
        else receive(event);
      });
      const tick = () => {
        if (!running || current !== generation) return;
        if (!handshaking) checkFreshness();
        if (
          !handshaking &&
          !state.busy &&
          recoverable &&
          (state.connection.kind === 'stale' || state.connection.kind === 'failed') &&
          scheduler.now() >= retryAt
        ) {
          attempts++;
          void reconnect();
          return;
        }
        monitor = scheduler.after(tick, 1000);
      };
      monitor = scheduler.after(tick, 1000);
      if (loaded.issue) report({ type: 'warning', message: loaded.issue });
      if (startup?.issue) report({ type: 'warning', message: startup.issue });
      const reply = await client.request({
        Action: handshake,
        ...(state.resumeOnStartup ? { ResumeOnStartup: true } : {}),
        ...(state.resumeOnStartup && lastPlanOnly ? { LastPlanOnly: true } : {}),
      });
      if (!reply.Success) throw new Error(reply.Message || '风扇服务尚未就绪，请重新连接。');
      if (firstFrame && running && generation === current) receive(firstFrame);
    } catch (error) {
      if (!running || current !== generation) return;
      update({
        connection: {
          kind: 'failed',
          message: error instanceof Error ? error.message : '连接风扇服务失败，请重试。',
        },
      });
    } finally {
      handshaking = false;
    }
  };
  const reconnect = () => {
    if (reconnectTask) return reconnectTask;
    stop();
    const task = start('reconnect').finally(() => {
      if (reconnectTask === task) reconnectTask = undefined;
    });
    reconnectTask = task;
    return task;
  };
  const run = async (
    command: Exclude<FanCommand, { Action: 'ready' | 'reconnect' }>,
  ): Promise<boolean> => {
    if (state.busy || state.connection.kind !== 'ready' || !gateway) return false;
    const current = generation;
    update({ busy: command.Action });
    try {
      const reply = await gateway.request(command);
      if (!running || generation !== current) return false;
      report({
        type: !reply.Success || reply.PersistenceError ? 'warning' : 'success',
        message: reply.Message || (reply.Success ? '操作完成' : '操作失败，请重试'),
      });
      if (reply.Success && command.Action === 'smart') saveMode(command.Mode);
      return reply.Success && !reply.PersistenceError;
    } catch (error) {
      if (running && generation === current)
        report({
          type: 'error',
          message: error instanceof Error ? error.message : '操作失败，请重试',
        });
      return false;
    } finally {
      if (running && generation === current) {
        update({ busy: null });
        synchronizeMode();
      }
    }
  };
  return {
    getSnapshot: () => viewState,
    setViewVisible(visible: boolean) {
      if (visible === viewVisible) return;
      viewVisible = visible;
      if (!visible) return;
      if (state.connection.kind === 'ready') checkFreshness();
      publish();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onFeedback(listener: (event: Feedback) => void) {
      feedback.add(listener);
      return () => {
        feedback.delete(listener);
      };
    },
    start,
    stop,
    reconnect() {
      attempts = 0;
      return reconnect();
    },
    setResumeOnStartup(enabled: boolean) {
      const issue = startupPreference?.write(enabled ? 'resume' : 'manual');
      if (issue) report({ type: 'warning', message: '启动选项未能保存，请重试。' });
      else {
        lastPlanOnly = false;
        update({ resumeOnStartup: enabled });
      }
    },
    selectMode(mode: CoolingMode) {
      if (state.busy || state.connection.kind !== 'ready') return Promise.resolve(false);
      saveMode(mode);
      return Promise.resolve(true);
    },
    applyPlan(profiles: FanProfile[]) {
      const prepared = structuredClone(profiles);
      for (const profile of prepared) {
        const error = validateProfile(profile);
        if (error) {
          report({ type: 'warning', message: error });
          return Promise.resolve(false);
        }
      }
      return run({ Action: 'plan', Profiles: prepared });
    },
    applyMode: (mode: CoolingMode) => run({ Action: 'smart', Mode: mode }),
    startSelectedMode: () => run({ Action: 'smart', Mode: state.selectedMode }),
    resumeSaved: () => run({ Action: 'resumeSaved' }),
    release: () => run({ Action: 'release' }),
    rescan: () => run({ Action: 'rescan' }),
    enableMotherboard: () => run({ Action: 'enableMotherboard' }),
    applyProfile(profile: FanProfile) {
      const prepared = structuredClone(profile);
      if (prepared.Excluded) prepared.Mode = 0;
      const error = validateProfile(prepared);
      if (error) {
        report({ type: 'warning', message: error });
        return Promise.resolve(false);
      }
      return run({ Action: 'apply', Profile: prepared });
    },
  };
}

export type FanController = ReturnType<typeof createFanController>;
