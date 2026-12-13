import { App, Button, Switch, Typography } from 'antd';
import { useEffect, useState } from 'react';
import version from '../../version.json';
import { SwitchRow } from '../cinna/Hub.tsx';
import { dialSoundEnabled, setDialSound } from '../features/fans/dialSound.ts';
import { useFanControl } from '../features/fans/FanControlProvider.tsx';
import type { CloseBehavior, ThemePreference } from '../platform/appearance.ts';
import type { WindowControls } from './runtime.ts';
import portrait from '../assets/cinna-portrait.png';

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

function DialSetting() {
  const { message } = App.useApp();
  const [enabled, setEnabled] = useState(dialSoundEnabled);
  return (
    <div className="setting-row">
      <label htmlFor="dial-sound">轮盘音效</label>
      <Switch
        id="dial-sound"
        checked={enabled}
        onChange={(value) => {
          setEnabled(value);
          const issue = setDialSound(value);
          if (issue) void message.warning(issue);
        }}
      />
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
  const [tab, setTab] = useState<'general' | 'about'>('general');
  return (
    <>
      <div className="settings-tabs">
        <SwitchRow
          label="设置内容"
          value={tab}
          onChange={setTab}
          options={
            [
              ['general', '偏好设置'],
              ['about', '关于'],
            ] as const
          }
        />
      </div>
      {tab === 'about' ? (
        <section className="fan-about">
          <div>
            <h2>FanController</h2>
            <p>风扇调节与温度监测</p>
            <dl>
              <dt>版本</dt>
              <dd>{version.version}</dd>
              <dt>开发者</dt>
              <dd>Cinna</dd>
            </dl>
            <Button onClick={onHelp}>使用帮助</Button>
          </div>
          <img src={portrait} alt="Cinna" draggable={false} />
        </section>
      ) : (
        <div className="settings-page">
          {windows.desktop && (
            <section className="settings-section">
              <h2>启动与后台</h2>
              <LoginSetting windows={windows} />
              <div className="setting-row">
                <label htmlFor="resume-on-startup">启动时继续上次调节</label>
                <Switch
                  id="resume-on-startup"
                  checked={state.resumeOnStartup}
                  disabled={busy}
                  onChange={controller.setResumeOnStartup}
                />
              </div>
              <div className="setting-row">
                <span>关闭窗口时</span>
                <SwitchRow<CloseBehavior>
                  value={closeBehavior}
                  label="关闭窗口时"
                  options={[
                    ['tray', '保留在托盘'],
                    ['exit', '退出并恢复原设置'],
                  ]}
                  onChange={onCloseBehavior}
                />
              </div>
            </section>
          )}
          <section className="settings-section">
            <h2>外观与声音</h2>
            <div className="setting-row">
              <span>主题</span>
              <SwitchRow<ThemePreference>
                label="主题"
                value={themePreference}
                onChange={onTheme}
                options={[
                  ['system', '跟随系统'],
                  ['light', '浅色'],
                  ['dark', '深色'],
                ]}
              />
            </div>
            <DialSetting />
          </section>
          {windows.desktop && (
            <section className="settings-section">
              <div className="setting-row">
                <span>退出时恢复原设置，恢复失败时保持运行</span>
                <Button danger disabled={busy} onClick={() => windows.act('exit')}>
                  立即退出
                </Button>
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}
