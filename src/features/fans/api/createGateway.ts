import type { DesktopPort } from '../../../platform/desktop.ts';
import type { FanGateway } from './gateway.ts';
import { createNativeGateway } from './nativeGateway.ts';

export function createGatewayFactory(
  port: DesktopPort | undefined,
  allowBrowserDemo: boolean,
): () => Promise<FanGateway> {
  return async () => {
    if (port) return createNativeGateway(port);
    if (
      allowBrowserDemo &&
      (typeof __FANCON_BROWSER_DEMO__ === 'undefined' || __FANCON_BROWSER_DEMO__)
    ) {
      const { createDemoGateway } = await import('./demoGateway.ts');
      return createDemoGateway();
    }
    throw new Error('未检测到 Windows 原生桥接。请从 FanController 桌面应用打开此界面。');
  };
}
