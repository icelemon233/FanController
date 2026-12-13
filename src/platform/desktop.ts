import type { CloseBehavior, ThemeMode, ThemePreference } from './appearance.ts';

export interface DesktopPort {
  loginItem?(enabled?: boolean): Promise<boolean>;
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export type WindowAction = 'minimize' | 'maximize' | 'close' | 'exit' | 'drag';
export type CaptionHover = 'none' | 'minimize' | 'maximize' | 'close';

export function getDesktopPort(): DesktopPort | undefined {
  const value: unknown = Reflect.get(window, 'fanController');
  if (!value || typeof value !== 'object') return undefined;
  if (
    typeof Reflect.get(value, 'postMessage') !== 'function' ||
    typeof Reflect.get(value, 'subscribe') !== 'function'
  )
    return undefined;
  const bridge = value as {
    loginItem?(enabled?: boolean): Promise<unknown>;
    postMessage(message: unknown): void;
    subscribe(listener: (event: { data: unknown }) => void): () => void;
  };
  // Cross the isolated preload boundary once per frame, including when both
  // window controls and the fan gateway are listening.
  const listeners = new Set<(event: { data: unknown }) => void>();
  let unsubscribe: (() => void) | undefined;
  const receive = (event: { data: unknown }) => {
    for (const listener of listeners) listener(event);
  };
  return {
    async loginItem(enabled) {
      const result = await bridge.loginItem?.(enabled);
      if (typeof result !== 'boolean') throw new Error('无法读取登录启动状态。');
      return result;
    },
    postMessage: (message) => bridge.postMessage(message),
    addEventListener(type, listener) {
      if (type !== 'message') return;
      unsubscribe ??= bridge.subscribe(receive);
      listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type !== 'message' || !listeners.delete(listener) || listeners.size) return;
      unsubscribe?.();
      unsubscribe = undefined;
    },
  };
}

export function createWindowControls(port: DesktopPort | undefined) {
  return {
    desktop: Boolean(port),
    async getLaunchAtLogin() {
      return (await port?.loginItem?.()) ?? false;
    },
    async setLaunchAtLogin(enabled: boolean) {
      if (!port?.loginItem) throw new Error('当前环境不支持登录启动。');
      const result = await port.loginItem(enabled);
      if (result !== enabled) throw new Error('未能更改登录启动，请检查 Windows 启动项设置。');
      return result;
    },
    act(action: WindowAction) {
      port?.postMessage({ Type: 'command', Id: '', Action: action });
    },
    setTheme(mode: ThemeMode, preference: ThemePreference = mode) {
      port?.postMessage({ Type: 'command', Action: 'theme', Message: mode, Mode: preference });
    },
    setCloseBehavior(behavior: CloseBehavior) {
      port?.postMessage({ Type: 'command', Action: 'closeBehavior', Message: behavior });
    },
    subscribeCaptionHover(listener: (hover: CaptionHover) => void) {
      const receive = ({ data }: { data: unknown }) => {
        if (!data || typeof data !== 'object' || Reflect.get(data, 'Type') !== 'caption-hover')
          return;
        const value: unknown = Reflect.get(data, 'Message');
        if (value === 'none' || value === 'minimize' || value === 'maximize' || value === 'close')
          listener(value);
      };
      port?.addEventListener('message', receive);
      return () => port?.removeEventListener('message', receive);
    },
    subscribeWindowState(listener: (maximized: boolean, visible: boolean) => void) {
      const receive = ({ data }: { data: unknown }) => {
        if (!data || typeof data !== 'object') return;
        if (Reflect.get(data, 'Type') !== 'window-state') return;
        const value: unknown = Reflect.get(data, 'Message');
        const visible: unknown = Reflect.get(data, 'Visible');
        if (visible !== undefined && typeof visible !== 'boolean') return;
        if (value === 'maximized' || value === 'normal')
          listener(value === 'maximized', visible ?? true);
      };
      port?.addEventListener('message', receive);
      return () => port?.removeEventListener('message', receive);
    },
  };
}
