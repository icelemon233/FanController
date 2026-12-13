import { App, Button, Select, Switch, Typography } from 'antd';
import { ChevronDown, Info, Monitor, Moon, Palette, Power, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import version from '../../version.json';
import { useFanControl } from '../features/fans/FanControlProvider.tsx';
import type { CloseBehavior, ThemePreference } from '../platform/appearance.ts';
import type { WindowControls } from './runtime.ts';

function ThemeSymbol({ preference }: { preference: ThemePreference }) {
  const Icon = preference === 'system' ? Monitor : preference === 'light' ? Sun : Moon;
  return <Icon aria-hidden="true" />;
}

function LoginSetting({ windows }: { windows: WindowControls }) {
  const { message } = App.useApp();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    void windows
      .getLaunchAtLogin()
      .then(
        (value) => {
          if (live) setEnabled(value);
        },
        () => {
          if (live) setEnabled(null);
        },
      )
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [windows]);
  const update = async (requested?: boolean) => {
    if (loading) return;
    setLoading(true);
    try {
      setEnabled(
        await (requested === undefined
          ? windows.getLaunchAtLogin()
          : windows.setLaunchAtLogin(requested)),
      );
    } catch (reason) {
      void message.error(reason instanceof Error ? reason.message : '登录启动设置未保存，请重试。');
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="setting-row">
      <label htmlFor="launch-at-login">登录后在托盘启动</label>
      {enabled === null && !loading ? (
        <div className="launch-retry">
          <Typography.Text type="warning" role="alert">
            未能读取启动项
          </Typography.Text>
          <Button id="launch-at-login" onClick={() => void update()}>
            重试
          </Button>
        </div>
      ) : (
        <Switch
          id="launch-at-login"
          data-testid="launch-at-login"
          checked={Boolean(enabled)}
          loading={loading}
          disabled={loading}
          aria-busy={loading}
          onChange={update}
        />
      )}
    </div>
  );
}

export default function AppSettings({
  themePreference,
  onTheme,
  closeBehavior,
  onCloseBehavior,
  windows,
  busy,
  onHelp,
}: {
  themePreference: ThemePreference;
  onTheme: (value: ThemePreference) => void;
  closeBehavior: CloseBehavior;
  onCloseBehavior: (value: CloseBehavior) => void;
  windows: WindowControls;
  busy: boolean;
  onHelp: () => void;
}) {
  const { state, controller } = useFanControl();
  return (
    <div className="settings-page">
      <section className="settings-section" aria-labelledby="appearance-heading">
        <Typography.Title id="appearance-heading" level={4}>
          <Palette aria-hidden="true" />
          外观
        </Typography.Title>
        <div className="setting-row">
          <label id="theme-label" htmlFor="app-theme">
            主题
          </label>
          <Select<ThemePreference>
            id="app-theme"
            data-testid="theme-select"
            aria-labelledby="theme-label"
            value={themePreference}
            onChange={onTheme}
            prefix={<ThemeSymbol preference={themePreference} />}
            suffixIcon={<ChevronDown aria-hidden="true" />}
            optionRender={({ data }) => (
              <span className="theme-option" data-testid={`theme-${data.value}`}>
                <ThemeSymbol
                  preference={
                    data.value === 'light' || data.value === 'dark' ? data.value : 'system'
                  }
                />
                {data.label}
              </span>
            )}
            options={[
              { value: 'system', label: '跟随系统' },
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
            ]}
          />
        </div>
      </section>
      {windows.desktop && (
        <section className="settings-section" aria-labelledby="window-heading">
          <Typography.Title id="window-heading" level={4}>
            <Power aria-hidden="true" />
            启动与退出
          </Typography.Title>
          <LoginSetting windows={windows} />
          <div className="setting-row">
            <label htmlFor="resume-on-startup">启动时继续上次调节</label>
            <Switch
              id="resume-on-startup"
              checked={state.resumeOnStartup}
              onChange={controller.setResumeOnStartup}
            />
          </div>
          <div className="setting-row">
            <label id="close-label" htmlFor="app-close-behavior">
              关闭窗口时
            </label>
            <Select<CloseBehavior>
              id="app-close-behavior"
              data-testid="close-select"
              aria-labelledby="close-label"
              value={closeBehavior}
              onChange={onCloseBehavior}
              suffixIcon={<ChevronDown aria-hidden="true" />}
              options={[
                { value: 'tray', label: '进入托盘' },
                { value: 'exit', label: '退出应用' },
              ]}
            />
            <Typography.Paragraph type="secondary">
              {closeBehavior === 'tray' ? '关闭后继续调节风扇。' : '关闭前恢复所有风扇的原设置。'}
            </Typography.Paragraph>
          </div>
          <div className="setting-row">
            <Typography.Text className="setting-label">退出应用</Typography.Text>
            <Button danger disabled={busy} onClick={() => windows.act('exit')}>
              恢复原设置并退出
            </Button>
            <Typography.Paragraph type="secondary">
              若恢复失败，应用会保持运行。
            </Typography.Paragraph>
          </div>
        </section>
      )}
      <section className="settings-section" aria-labelledby="about-heading">
        <Typography.Title id="about-heading" level={4}>
          <Info aria-hidden="true" />
          关于
        </Typography.Title>
        <div className="about-details">
          <div>
            <Typography.Text>FanController</Typography.Text>
            <Typography.Paragraph type="secondary">
              {version.version} · 开发者 Cinna
            </Typography.Paragraph>
          </div>
          <Button onClick={onHelp}>使用帮助</Button>
        </div>
      </section>
    </div>
  );
}
