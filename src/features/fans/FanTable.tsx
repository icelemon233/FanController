import { Button, Empty, Typography } from 'antd';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';
import { curveLabel, sourceLabel } from './coolingPlan.ts';
import { channelGroups, effectiveProfile } from './editorDraft.ts';
import { channelName, rpmFor, type Snapshot } from './model.ts';

export default function FanTable({
  snapshot,
  connected,
  busy,
  onConfigure,
}: {
  snapshot: Snapshot;
  connected: boolean;
  busy: boolean;
  onConfigure: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  if (!snapshot.Snapshot.Channels.length) return <Empty description="未检测到可控风扇" />;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: The wide table needs a keyboard-accessible horizontal scroll viewport.
    <section className="fan-grid-scroll" aria-label="各组风扇运行状态" tabIndex={0}>
      <table className="fan-grid">
        <thead>
          <tr>
            <th scope="col">风扇</th>
            <th scope="col">控制状态</th>
            <th scope="col" className="fan-source">
              温度来源
            </th>
            <th scope="col" className="number-cell">
              目标输出
            </th>
            <th scope="col" className="number-cell">
              实测转速
            </th>
            <th scope="col">
              <span className="visually-hidden">操作</span>
            </th>
          </tr>
        </thead>
        {channelGroups(snapshot).map((group) => (
          <tbody key={group.key}>
            <tr className="fan-group-row">
              <th colSpan={6} scope="colgroup">
                {group.label}
              </th>
            </tr>
            {group.channels.map((channel) => {
              const name = channelName(channel, snapshot);
              const rpm = connected ? rpmFor(channel, snapshot) : null;
              const profile =
                channel.Owned && channel.ActiveProfile
                  ? effectiveProfile(channel.ActiveProfile, channel)
                  : undefined;
              const status = !connected
                ? '状态未确认'
                : channel.Error
                  ? '控制异常'
                  : channel.Owned
                    ? channel.Status
                    : '原设置';
              const source = profile?.Mode === 2 ? sourceLabel(profile.Source, snapshot) : null;
              const target = connected && channel.Owned ? channel.Target : null;
              const warning = channel.Error || channel.Status.includes('保护');
              return (
                <Fragment key={channel.Id}>
                  <tr>
                    <th scope="row">
                      <div className="fan-name-cell">
                        {profile && (
                          <Button
                            type="text"
                            size="small"
                            className="fan-expand"
                            aria-label={`${expanded === channel.Id ? '收起' : '查看'}${name}当前参数`}
                            aria-expanded={expanded === channel.Id}
                            onClick={() => setExpanded(expanded === channel.Id ? null : channel.Id)}
                            icon={
                              expanded === channel.Id ? (
                                <ChevronDown aria-hidden="true" />
                              ) : (
                                <ChevronRight aria-hidden="true" />
                              )
                            }
                          />
                        )}
                        <div className="fan-identification">
                          <span title={`${name} · ${channel.Device} · ${channel.Id}`}>{name}</span>
                          {source && (
                            <small className="compact-source" title={source}>
                              {source}
                            </small>
                          )}
                        </div>
                      </div>
                    </th>
                    <td>
                      {connected && (channel.Owned || warning) ? (
                        <span
                          className="fan-status"
                          data-warning={Boolean(warning)}
                          title={channel.Error || undefined}
                        >
                          {status}
                        </span>
                      ) : (
                        <Typography.Text type="secondary">{status}</Typography.Text>
                      )}
                    </td>
                    <td className="fan-source">
                      {source ? <span title={source}>{source}</span> : '—'}
                    </td>
                    <td className="number-cell">
                      {target === null ? (
                        '—'
                      ) : (
                        <span className="target-output">
                          <span aria-hidden="true" className="target-track">
                            <span style={{ width: `${Math.max(0, Math.min(100, target))}%` }} />
                          </span>
                          {target}%
                        </span>
                      )}
                    </td>
                    <td className="number-cell">
                      {rpm === null ? '—' : `${Math.round(rpm).toLocaleString()} RPM`}
                    </td>
                    <td className="fan-action">
                      <Button
                        type="link"
                        size="small"
                        aria-label={`调节${name}`}
                        data-testid={`configure-${channel.Id}`}
                        disabled={busy}
                        onClick={() => onConfigure(channel.Id)}
                      >
                        调节
                      </Button>
                    </td>
                  </tr>
                  {profile && expanded === channel.Id && (
                    <tr className="fan-expanded-row">
                      <td colSpan={6}>
                        <Typography.Text className="curve-summary">
                          {curveLabel(profile)}
                        </Typography.Text>
                        <Typography.Text type="secondary">
                          最低输出 {profile.Minimum}%
                          {profile.Mode === 2
                            ? ` · 升温 ${profile.RiseSeconds ?? 0} 秒 / 降温 ${profile.FallSeconds ?? 0} 秒`
                            : ''}
                          {connected ? '' : ' · 上次已知参数'}
                        </Typography.Text>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        ))}
      </table>
    </section>
  );
}
