import { Fan, Gpu } from 'lucide-react';
import { Checkbox, Select, Typography } from 'antd';
import { type PlanEntry, roleLabels } from './coolingPlan.ts';
import { channelGroups } from './editorDraft.ts';
import { channelName, rpmFor, type Snapshot } from './model.ts';

export default function FanChannelList({
  snapshot,
  selectedId,
  onSelect,
  busy,
  connected,
  entries,
  onInclude,
}: {
  snapshot: Snapshot;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  busy: boolean;
  connected: boolean;
  entries?: PlanEntry[];
  onInclude?: (id: string, included: boolean) => void;
}) {
  if (!entries && snapshot.Snapshot.Channels.length < 2) return null;
  const selected = entries?.find((entry) => entry.profile.Id === selectedId);
  const included = entries?.filter((entry) => entry.included).length ?? 0;
  const inclusion = (entry: PlanEntry, compact = false) => (
    <Checkbox
      aria-label={`调节${entry.profile.Name}`}
      data-testid={`plan-include-${compact ? 'compact-' : ''}${entry.profile.Id}`}
      checked={entry.included}
      disabled={busy || entry.profile.Role === 'Unknown' || entry.profile.Role === 'Pump'}
      onChange={(event) => onInclude?.(entry.profile.Id, event.target.checked)}
    >
      {compact ? `参与方案 (${included}/${entries?.length})` : null}
    </Checkbox>
  );
  return (
    <aside className="channel-panel" aria-label={entries ? '参与方案的风扇' : '选择风扇'}>
      <div className="channel-panel-heading">
        <Typography.Text strong>{entries ? '参与调节' : '风扇通道'}</Typography.Text>
        <Typography.Text type="secondary">
          {entries ? `${included} / ${entries.length}` : `${snapshot.Snapshot.Channels.length} 组`}
        </Typography.Text>
      </div>
      <div className="channel-picker">
        <Select
          aria-label="选择编辑的风扇"
          value={selectedId}
          disabled={busy}
          onChange={onSelect}
          options={channelGroups(snapshot).map((group) => ({
            label: group.label,
            options: group.channels.map((channel) => ({
              value: channel.Id,
              label:
                entries?.find((entry) => entry.profile.Id === channel.Id)?.profile.Name ||
                channelName(channel, snapshot),
            })),
          }))}
        />
        {selected && <div className="compact-inclusion">{inclusion(selected, true)}</div>}
      </div>
      <div className="channel-list">
        {channelGroups(snapshot).map((group) => (
          <section key={group.key} aria-label={group.label}>
            <div className="channel-group-title">{group.label}</div>
            {group.channels.map((channel) => {
              const entry = entries?.find((item) => item.profile.Id === channel.Id);
              const name = entry?.profile.Name || channelName(channel, snapshot);
              const rpm = connected ? rpmFor(channel, snapshot) : null;
              const status = !connected
                ? '待读数'
                : channel.Error
                  ? '控制异常'
                  : channel.Owned
                    ? channel.Status
                    : '原设置';
              return (
                <div
                  key={channel.Id}
                  className="channel-list-row"
                  data-selected={channel.Id === selectedId}
                >
                  {entry && inclusion(entry)}
                  <button
                    type="button"
                    className="channel-choice"
                    aria-label={`编辑${name}`}
                    aria-current={channel.Id === selectedId ? 'true' : undefined}
                    data-testid={`${entries ? 'plan-edit' : 'configure'}-${channel.Id}`}
                    disabled={busy}
                    onClick={() => onSelect(channel.Id)}
                  >
                    {channel.Group === 'GPU' ? (
                      <Gpu aria-hidden="true" />
                    ) : (
                      <Fan aria-hidden="true" />
                    )}
                    <span className="channel-name" title={name}>
                      {name}
                    </span>
                    <span className="channel-reading" title={status}>
                      {entry?.profile.Role === 'Unknown' || entry?.profile.Role === 'Pump'
                        ? roleLabels[entry.profile.Role]
                        : `${rpm === null ? '—' : Math.round(rpm).toLocaleString('en-US')} RPM`}
                    </span>
                  </button>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </aside>
  );
}
