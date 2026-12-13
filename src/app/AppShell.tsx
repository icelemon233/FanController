import { Alert, App, Button, Card, Empty, Layout, Skeleton, Space, Tag, Typography } from 'antd';
import { CircleHelp, RotateCw, Settings } from 'lucide-react';
import { lazy, type PointerEvent, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import appIcon from '../assets/tray.png';
import compactDark from '../assets/tray-dark.png';
import displayDark from '../assets/app-icon-dark.png';
import displayIcon from '../assets/app-icon.png';
import { BackHome, SwitchRow } from '../cinna/Hub.tsx';
import type { DraftGuard } from '../components/useDraftClose.ts';
import { WindowGlyph } from '../components/WindowGlyph.tsx';
import { ConnectionNotice } from '../features/fans/ConnectionNotice.tsx';
import type { ConfigurationRequest } from '../features/fans/editorDraft.ts';
import { useFanControl } from '../features/fans/FanControlProvider.tsx';
import { channelName, summarizeFans } from '../features/fans/model.ts';
import { primaryChannel } from '../features/fans/timeline.ts';
import type { CloseBehavior, ThemeMode, ThemePreference } from '../platform/appearance.ts';
import type { ChoicePreference } from '../platform/preferences.ts';
import type { CaptionHover } from '../platform/desktop.ts';
import AppSettings from './AppSettings.tsx';
import type { WindowControls } from './runtime.ts';
const FanOverview = lazy(() => import('../features/fans/FanOverview.tsx'));
const FanConfiguration = lazy(() => import('../features/fans/FanConfiguration.tsx'));
const Devices = lazy(() => import('../features/fans/FanTable.tsx'));
const FanMonitor = lazy(() => import('../features/fans/FanMonitor.tsx'));
const SetupDialog = lazy(() => import('../features/fans/SetupDialog.tsx'));
const HelpDialog = lazy(() => import('../features/fans/HelpDialog.tsx'));
type AppPage = 'home' | 'adjust' | 'devices' | 'sensors' | 'settings';
const pageNames = {
  home: '首页',
  adjust: '风扇调节',
  devices: '设备管理',
  sensors: '运行监测',
  settings: '设置',
};
const interactive =
  'button,a,input,select,textarea,[role="button"],[role="menuitem"],[contenteditable]';
function initialPage(): AppPage {
  const qa: unknown = Reflect.get(window, '__fanControllerUiQa');
  const page: unknown = qa && typeof qa === 'object' ? Reflect.get(qa, 'page') : null;
  return page === 'devices' || page === 'adjust' || page === 'settings' || page === 'sensors'
    ? page
    : 'home';
}
export default function AppShell({
  mode,
  themePreference,
  onTheme,
  windows,
  closePreference,
}: {
  mode: ThemeMode;
  themePreference: ThemePreference;
  onTheme: (value: ThemePreference) => void;
  windows: WindowControls;
  closePreference: ChoicePreference<CloseBehavior>;
}) {
  const { state, controller } = useFanControl();
  const { message } = App.useApp();
  const [page, setPage] = useState<AppPage>(initialPage);
  const [configuration, setConfiguration] = useState<ConfigurationRequest>({
    kind: 'single',
    session: 0,
  });
  const seq = useRef(0);
  const draftGuard = useRef<DraftGuard | null>(null);
  const registerGuard = useCallback((guard: DraftGuard | null) => {
    draftGuard.current = guard;
  }, []);
  const [setup, setSetup] = useState(false);
  const [help, setHelp] = useState<'control' | 'protection' | null>(null);
  const [initialClose] = useState(() => closePreference.read());
  const [closeBehavior, setCloseBehavior] = useState(initialClose.value);
  const [maximized, setMaximized] = useState(false);
  const [windowVisible, setWindowVisible] = useState(true);
  const [captionHover, setCaptionHover] = useState<CaptionHover>('none');
  const { snapshot, busy } = state;
  const frame = snapshot?.Snapshot;
  const summary = snapshot ? summarizeFans(snapshot) : undefined;
  const connected = state.connection.kind === 'ready';
  useEffect(() => {
    if (initialClose.issue) void message.warning(initialClose.issue);
  }, [initialClose, message]);
  useEffect(() => windows.setCloseBehavior(closeBehavior), [closeBehavior, windows]);
  useEffect(
    () =>
      windows.subscribeWindowState((isMaximized, visible) => {
        controller.setViewVisible(visible);
        setWindowVisible(visible);
        if (visible) setMaximized(isMaximized);
      }),
    [controller, windows],
  );
  useEffect(() => windows.subscribeCaptionHover(setCaptionHover), [windows]);
  const navigating = useRef(false);
  const focusReturn = useRef<string | undefined>(undefined);
  const leave = useCallback(
    (next: AppPage, open?: () => void) => {
      const action = () => {
        if (page === 'home')
          focusReturn.current = document.activeElement?.getAttribute('data-testid') ?? undefined;
        navigating.current = true;
        open?.();
        setPage(next);
      };
      if (draftGuard.current) draftGuard.current(action);
      else action();
    },
    [page],
  );
  const home = useCallback(() => leave('home'), [leave]);
  const returnFromEditor = useCallback(() => {
    // The editor has already confirmed its own draft before calling onClose.
    navigating.current = true;
    setPage('home');
  }, []);
  const multiple = (frame?.Channels.length ?? 0) > 1;
  useEffect(() => {
    if (!navigating.current) return;
    navigating.current = false;
    const region = document.querySelector<HTMLElement>('.fan-page');
    if (!region) return;
    region.scrollTop = 0;
    const target =
      page === 'home' && focusReturn.current
        ? region.querySelector<HTMLElement>(
            '[data-testid="' + CSS.escape(focusReturn.current) + '"]',
          )
        : null;
    (target ?? region).focus({ preventScroll: true });
  }, [page]);
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        page === 'home' ||
        setup ||
        help ||
        e.isComposing ||
        document.querySelector('.ant-modal-wrap:not([style*="display: none"]),.ant-select-open')
      )
        return;
      if (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable]'))
        return;
      home();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [page, setup, help, home]);
  const configure = (kind: 'single' | 'plan', channelId?: string) =>
    leave('adjust', () => {
      const session = ++seq.current;
      setConfiguration(
        kind === 'plan'
          ? { kind, session }
          : { kind, session, channelId: channelId ?? (snapshot && primaryChannel(snapshot)?.Id) },
      );
    });
  const chooseCloseBehavior = (next: CloseBehavior) => {
    const issue = closePreference.write(next);
    if (issue) void message.warning(issue);
    else setCloseBehavior(next);
  };
  const dragWindow = (event: PointerEvent<HTMLElement>) => {
    if (!windows.desktop || event.button !== 0 || !event.isPrimary) return;
    const target = event.target;
    if (
      !(target instanceof Element) ||
      !target.closest('[data-window-drag]') ||
      target.closest(interactive)
    )
      return;
    event.preventDefault();
    windows.act('drag');
  };
  const loading = (
    <Card className="fan-loading" role="status" aria-busy="true" aria-label="正在读取设备状态">
      <Skeleton active paragraph={{ rows: 5 }} />
    </Card>
  );
  return (
    <Layout className="app-layout cn-suite" data-ui data-theme={mode} onPointerDown={dragWindow}>
      <Layout.Header className="app-header" data-window-drag>
        <div className="brand">
          {page !== 'home' && <BackHome onClick={home} />}
          <img
            className="brand-image"
            data-testid="app-brand-icon"
            src={mode === 'dark' ? compactDark : appIcon}
            srcSet={`${mode === 'dark' ? compactDark : appIcon} 1x, ${mode === 'dark' ? displayDark : displayIcon} 2x`}
            alt=""
            draggable={false}
            width={26}
            height={26}
          />
          <Typography.Text className="brand-name">FanController</Typography.Text>
          {frame?.Demo && (
            <Tag color="warning" title="使用模拟读数，操作只影响演示风扇">
              演示模式
            </Tag>
          )}
        </div>
        <div className="header-actions">
          {page !== 'settings' && (
            <button
              className="cn-plain"
              type="button"
              data-testid="nav-settings"
              onClick={() => leave('settings')}
            >
              <Settings aria-hidden="true" />
              设置
            </button>
          )}
          {windows.desktop && (
            <Space size={0} className="window-actions">
              <Button
                type="text"
                aria-label="最小化"
                className={captionHover === 'minimize' ? 'caption-native-hover' : undefined}
                title="最小化到任务栏"
                icon={<WindowGlyph kind="minimize" />}
                onClick={() => windows.act('minimize')}
              />
              <Button
                type="text"
                aria-label={maximized ? '还原窗口' : '最大化窗口'}
                title={maximized ? '还原窗口' : '最大化窗口'}
                data-testid="window-maximize"
                className={captionHover === 'maximize' ? 'caption-native-hover' : undefined}
                icon={<WindowGlyph kind={maximized ? 'restore' : 'maximize'} />}
                onClick={() => windows.act('maximize')}
              />
              <Button
                type="text"
                aria-label="关闭窗口"
                title={closeBehavior === 'tray' ? '关闭到托盘，继续调节风扇' : '恢复原设置并退出'}
                className={
                  captionHover === 'close' ? 'window-close caption-native-hover' : 'window-close'
                }
                icon={<WindowGlyph kind="close" />}
                onClick={() => windows.act('close')}
              />
            </Space>
          )}
        </div>
      </Layout.Header>
      <main
        tabIndex={-1}
        className="fan-page"
        data-page={page}
        key={page}
        aria-label={pageNames[page]}
      >
        {page !== 'home' && (
          <div className="fan-page-head">
            <h1>{pageNames[page]}</h1>
            {page === 'adjust' && (multiple || configuration.kind === 'plan') && (
              <SwitchRow
                label="配置范围"
                value={configuration.kind}
                options={
                  [
                    ['single', '单组调节'],
                    ['plan', '批量方案'],
                  ] as const
                }
                disabled={Boolean(busy)}
                onChange={(v) => {
                  if (v !== configuration.kind) configure(v);
                }}
              />
            )}
            {page === 'devices' && (
              <>
                {summary?.needsSetup && (
                  <Button
                    data-testid="enable-motherboard"
                    disabled={!connected || Boolean(busy)}
                    onClick={() => setSetup(true)}
                  >
                    主板访问
                  </Button>
                )}
                <Button
                  icon={<RotateCw aria-hidden="true" />}
                  loading={busy === 'rescan'}
                  disabled={!connected || Boolean(busy)}
                  onClick={() => void controller.rescan()}
                >
                  重新检测
                </Button>
                {multiple && (
                  <Button type="primary" disabled={Boolean(busy)} onClick={() => configure('plan')}>
                    批量调节
                  </Button>
                )}
              </>
            )}
            {page === 'settings' && (
              <Button
                type="text"
                icon={<CircleHelp aria-hidden="true" />}
                onClick={() => setHelp('control')}
              >
                使用帮助
              </Button>
            )}
          </div>
        )}
        <ConnectionNotice />
        {snapshot && summary && summary.abnormal.length > 0 && page !== 'settings' && (
          <Alert
            className="protection-alert"
            type="warning"
            showIcon
            title="风扇保护与故障"
            description={summary.abnormal
              .map((ch) => channelName(ch, snapshot) + ' ' + (ch.Error ?? ch.Status))
              .join('，')}
            action={<Button onClick={() => setHelp('protection')}>查看保护说明</Button>}
          />
        )}
        {page === 'settings' ? (
          <AppSettings
            themePreference={themePreference}
            onTheme={onTheme}
            closeBehavior={closeBehavior}
            onCloseBehavior={chooseCloseBehavior}
            windows={windows}
            busy={Boolean(busy)}
            onHelp={() => setHelp('control')}
          />
        ) : !snapshot ? (
          state.connection.kind === 'connecting' || state.connection.kind === 'reconnecting' ? (
            loading
          ) : (
            <Card>
              <Empty description="尚未读取到设备状态" />
            </Card>
          )
        ) : (
          <Suspense fallback={loading}>
            {page === 'home' ? (
              <FanOverview
                visible={windowVisible}
                dark={mode === 'dark'}
                onConfigure={(id) => configure('single', id)}
                onSetup={() => setSetup(true)}
                onDevices={() => leave('devices')}
                onMonitor={() => leave('sensors')}
              />
            ) : page === 'sensors' ? (
              <FanMonitor />
            ) : page === 'devices' ? (
              <Devices
                snapshot={snapshot}
                connected={connected}
                busy={Boolean(busy)}
                onConfigure={(id) => configure('single', id)}
              />
            ) : (
              <FanConfiguration
                key={configuration.session}
                request={configuration}
                registerGuard={registerGuard}
                onClose={returnFromEditor}
              />
            )}
          </Suspense>
        )}
      </main>
      <Suspense fallback={null}>
        {setup && <SetupDialog open onClose={() => setSetup(false)} />}
        {help && <HelpDialog tab={help} onClose={() => setHelp(null)} />}
      </Suspense>
    </Layout>
  );
}
