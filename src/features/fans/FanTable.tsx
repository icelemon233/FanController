import { Button, Empty } from 'antd';
import { Fan, Gpu, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { SwitchRow } from '../../cinna/Hub.tsx';
import { sourceLabel } from './coolingPlan.ts';
import { channelGroups } from './editorDraft.ts';
import { channelName, rpmFor, selectedProfile, type Snapshot } from './model.ts';

type Filter = 'all' | 'managed' | 'gpu' | 'board';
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
  const [filter, setFilter] = useState<Filter>('all');
  const list = channelGroups(snapshot).flatMap((g) => g.channels);
  const control = list.filter((c) => c.Owned);
  const gpu = list.filter((c) => c.Group === 'GPU');
  const board = list.filter((c) => c.Group !== 'GPU');
  const sets = { all: list, managed: control, gpu, board };
  return (
    <>
      <div className="device-filters">
        <SwitchRow<Filter>
          label="筛选设备"
          value={filter}
          onChange={setFilter}
          options={[
            ['all', '全部 ' + list.length],
            ['managed', '已接管 ' + (connected ? control.length : '—')],
            ['gpu', '显卡 ' + gpu.length],
            ['board', '主板 ' + board.length],
          ]}
        />
      </div>
      <section className="fan-devices" aria-label="各组风扇运行状态">
        {sets[filter].length === 0 ? (
          <Empty description={!list.length ? '未检测到可控风扇' : '当前筛选没有匹配的风扇'} />
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">风扇</th>
                <th scope="col">控制状态</th>
                <th scope="col">温度来源</th>
                <th scope="col">目标输出</th>
                <th scope="col">实测转速</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {sets[filter].map((c) => {
                const title = channelName(c, snapshot);
                const speed = connected ? rpmFor(c, snapshot) : null;
                const active = connected && c.Owned && !c.Error ? c.ActiveProfile : undefined;
                const status = !connected
                  ? '未确认'
                  : c.Error
                    ? '控制异常'
                    : c.Owned
                      ? c.Status
                      : selectedProfile(c, snapshot)?.Excluded
                        ? '已排除'
                        : '原设置';
                const Icon = c.Group === 'GPU' ? Gpu : Fan;
                const alert = c.Error || c.Status.includes('保护');
                return (
                  <tr key={c.Id}>
                    <th scope="row">
                      <div className="channel-cell">
                        <Icon aria-hidden="true" />
                        <span>{title}</span>
                      </div>
                    </th>
                    <td data-tone={alert ? 'warning' : active ? 'active' : 'ordinary'}>{status}</td>
                    <td>{active?.Mode === 2 ? sourceLabel(active.Source, snapshot) : '—'}</td>
                    <td>{active && c.Target !== null ? Math.round(c.Target) + '%' : '—'}</td>
                    <td>
                      {speed === null ? '—' : Math.round(speed).toLocaleString('en-US') + ' RPM'}
                    </td>
                    <td>
                      <Button
                        type="link"
                        data-testid={'configure-' + c.Id}
                        aria-label={'调节' + title}
                        icon={<SlidersHorizontal aria-hidden="true" />}
                        disabled={busy}
                        onClick={() => onConfigure(c.Id)}
                      >
                        调节
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
