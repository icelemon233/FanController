import { createGatewayFactory } from '../features/fans/api/createGateway.ts';
import { createFanController, type StartupPlan } from '../features/fans/controller.ts';
import { isCoolingMode } from '../features/fans/model.ts';
import {
  isCloseBehavior,
  isNavigationPreference,
  isThemePreference,
} from '../platform/appearance.ts';
import { createChoicePreference } from '../platform/preferences.ts';
import { createWindowControls, getDesktopPort } from '../platform/desktop.ts';

export type { ThemeMode } from '../platform/appearance.ts';

export function createAppRuntime() {
  const port = getDesktopPort();
  const storage = () => window.localStorage;
  return {
    fans: createFanController(
      createGatewayFactory(port, __FANCON_BROWSER_DEMO__),
      createChoicePreference(storage, 'cinna-fancon-mode', isCoolingMode, '均衡'),
      undefined,
      createChoicePreference(
        storage,
        'cinna-fancon-startup-plan',
        (value): value is StartupPlan =>
          value === 'manual' || value === 'resume' || value === 'last',
        'last',
      ),
    ),
    theme: createChoicePreference(storage, 'cinna-fancon-theme', isThemePreference, 'system'),
    closeBehavior: createChoicePreference(storage, 'cinna-fancon-close', isCloseBehavior, 'tray'),
    navigation: createChoicePreference(
      storage,
      'cinna-fancon-navigation',
      isNavigationPreference,
      'expanded',
    ),
    windows: { ...createWindowControls(port), reload: () => window.location.reload() },
  };
}
export type WindowControls = ReturnType<typeof createAppRuntime>['windows'];
