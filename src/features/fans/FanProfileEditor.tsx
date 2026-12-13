import { Alert, Button, Form, Input, Modal, Select, Typography } from 'antd';
import { useId, useState } from 'react';
import { SwitchRow } from '../../cinna/Hub.tsx';
import { NumberInput } from '../../components/NumberInput.tsx';
import { ManualDial } from './Instruments.tsx';
import CurveEditor from './CurveEditor.tsx';
import { controlChoice, outputRange } from './editorDraft.ts';
import { roleLabels } from './coolingPlan.ts';
import {
  type Channel,
  type FanProfile,
  type FanRole,
  readSourceTemperature,
  rpmFor,
  type Snapshot,
} from './model.ts';
export default function FanProfileEditor({
  draft,
  channel,
  snapshot,
  busy,
  connected,
  included = true,
  scope,
  onPatch,
  onRole,
  onUseQuiet,
}: {
  draft: FanProfile;
  channel: Channel;
  snapshot: Snapshot;
  busy: boolean;
  connected: boolean;
  included?: boolean;
  scope: 'single' | 'plan';
  onPatch: (value: Partial<FanProfile>) => void;
  onRole: (role: FanRole) => void;
  onUseQuiet: () => void;
}) {
  const [more, setMore] = useState(false);
  const fieldId = useId();
  const role = draft.Role ?? 'Unknown';
  const known = role !== 'Unknown' && role !== 'Pump';
  const fixedRole = channel.Group === 'GPU' || /pump|水泵/i.test(channel.Name);
  const editable = !busy && included;
  const prefix = scope === 'plan' ? '方案' : '单组';
  const rpm = connected ? rpmFor(channel, snapshot) : null;
  const temperature =
    connected && draft.Mode === 2 ? readSourceTemperature(snapshot.Snapshot, draft.Source) : null;
  const { floor, ceiling } = outputRange(draft, channel);
  const current =
    draft.Excluded && scope === 'single'
      ? 'exclude'
      : draft.Mode === 2
        ? 'curve'
        : draft.Mode === 1
          ? 'fixed'
          : 'default';
  const roleField = (
    <Form.Item label="风扇用途" htmlFor={fieldId + '-role'}>
      <Select
        id={fieldId + '-role'}
        data-testid={scope + '-role-' + channel.Id}
        aria-label="风扇用途"
        value={role}
        disabled={busy || fixedRole}
        onChange={onRole}
        options={(['Unknown', 'CPU', 'Case', 'Pump'] as const).map((value) => ({
          value,
          label: roleLabels[value],
        }))}
      />
    </Form.Item>
  );
  const settings = (
    <Button type="text" className="profile-open" disabled={busy} onClick={() => setMore(true)}>
      通道选项
    </Button>
  );
  const profileLabel = draft.Name || channel.Name;
  return (
    <section className="profile-editor" aria-label={profileLabel + '参数'}>
      <div className="profile-heading">
        <div className="profile-identity">
          <h2 tabIndex={-1} title={profileLabel}>
            {profileLabel}
          </h2>
          <span>
            {temperature === null ? '' : Math.round(temperature) + '°C · '}
            {rpm === null ? '—' : Math.round(rpm).toLocaleString('en-US')} RPM
          </span>
        </div>
        {known && included ? (
          <SwitchRow<'curve' | 'fixed' | 'default' | 'exclude'>
            value={current}
            label={prefix + '控制方式'}
            disabled={!editable}
            options={
              scope === 'single'
                ? [
                    ['curve', '温度曲线'],
                    ['fixed', '固定输出'],
                    ['default', '原设置'],
                    ['exclude', '排除'],
                  ]
                : [
                    ['curve', '温度曲线'],
                    ['fixed', '固定输出'],
                  ]
            }
            onChange={(next) =>
              onPatch(
                controlChoice(
                  draft,
                  next === 'curve' ? 2 : next === 'fixed' ? 1 : next === 'exclude' ? 'exclude' : 0,
                  channel,
                  snapshot,
                ),
              )
            }
          />
        ) : scope === 'plan' && !included && known ? null : (
          settings
        )}
      </div>
      {!known && (
        <>
          <Alert
            type="info"
            showIcon
            title={role === 'Pump' ? '水泵保留原设置' : '先按实际接线确认风扇用途'}
          />
          {!fixedRole && (
            <Form layout="vertical" requiredMark={false}>
              {roleField}
            </Form>
          )}
        </>
      )}
      {scope === 'plan' && !included && known && (
        <Alert
          type="info"
          title={
            channel.Owned
              ? '应用方案后，这组风扇会恢复原设置'
              : draft.Excluded
                ? '这组风扇已排除，勾选后可重新调节。'
                : '勾选这组风扇后即可编辑。'
          }
        />
      )}
      {known && included && (
        <Form requiredMark={false} disabled={!editable} layout="vertical" className="profile-form">
          {draft.Mode === 2 && (
            <>
              <div className="profile-source">
                <label htmlFor={fieldId + '-source'}>温度来源</label>
                <Select
                  id={fieldId + '-source'}
                  value={draft.Source}
                  aria-label={prefix + '温度来源'}
                  onChange={(Source) => onPatch({ Source })}
                  options={[
                    { value: 'group/cpu', label: 'CPU 最高温度' },
                    { value: 'group/gpu', label: 'GPU 温度（优先核心）' },
                    { value: 'group/mix', label: 'CPU / GPU 较高温度（两者都需可用）' },
                    ...snapshot.Snapshot.Sensors.filter(
                      (sensor) =>
                        sensor.Kind === 'Temperature' &&
                        !(
                          channel.Id.startsWith('adlx/') &&
                          sensor.Group === 'GPU' &&
                          !sensor.Id.startsWith(channel.Id + '/')
                        ),
                    ).map((sensor) => ({
                      value: sensor.Id,
                      label: sensor.Device + ' · ' + sensor.Name,
                    })),
                  ]}
                />
                <Button type="link" size="small" disabled={!editable} onClick={onUseQuiet}>
                  载入安静曲线
                </Button>
                {settings}
              </div>
              <div className="profile-curve">
                <CurveEditor
                  points={draft.Points}
                  minimum={floor}
                  maximum={ceiling}
                  disabled={!editable}
                  onChange={(Points) => onPatch({ Points })}
                />
              </div>
            </>
          )}
          {draft.Mode === 1 && (
            <ManualDial
              value={draft.Manual}
              minimum={floor}
              maximum={ceiling}
              disabled={!editable}
              onChange={(Manual) => onPatch({ Manual })}
            />
          )}
          {draft.Mode === 0 ? (
            <>
              <Alert
                type="info"
                title={
                  draft.Excluded
                    ? '恢复原设置，安静、自动和冷却都将跳过这组风扇。'
                    : '恢复原设置，下次选择散热模式时仍可接管。'
                }
              />
              <div>{settings}</div>
            </>
          ) : (
            <div className="profile-parameters">
              <label htmlFor={fieldId + '-minimum'}>
                最低输出
                <NumberInput
                  id={fieldId + '-minimum'}
                  aria-label={prefix + '最低输出'}
                  value={draft.Minimum}
                  min={20}
                  max={100}
                  precision={0}
                  suffix="%"
                  onChange={(Minimum) => {
                    if (Minimum !== null) onPatch({ Minimum });
                  }}
                />
              </label>
              {draft.Mode === 2 ? (
                <>
                  <label htmlFor={fieldId + '-rise'}>
                    升温平滑
                    <NumberInput
                      id={fieldId + '-rise'}
                      aria-label={prefix + '升温平滑'}
                      value={draft.RiseSeconds ?? 0}
                      min={0}
                      max={30}
                      suffix="秒"
                      onChange={(RiseSeconds) => onPatch({ RiseSeconds })}
                    />
                  </label>
                  <label htmlFor={fieldId + '-fall'}>
                    降温平滑
                    <NumberInput
                      id={fieldId + '-fall'}
                      aria-label={prefix + '降温平滑'}
                      value={draft.FallSeconds ?? 0}
                      min={0}
                      max={120}
                      suffix="秒"
                      onChange={(FallSeconds) => onPatch({ FallSeconds })}
                    />
                  </label>
                </>
              ) : (
                settings
              )}
            </div>
          )}
          {floor !== draft.Minimum && draft.Mode !== 0 && (
            <Typography.Text type="warning" role="status">
              硬件实际下限为 {floor}%
            </Typography.Text>
          )}
        </Form>
      )}
      <Modal
        title="通道选项"
        open={more}
        onCancel={() => setMore(false)}
        centered
        footer={
          <Button type="primary" onClick={() => setMore(false)}>
            完成
          </Button>
        }
      >
        <Form layout="vertical" className="device-options" disabled={busy} requiredMark={false}>
          <Form.Item label="显示名称" htmlFor={fieldId + '-name'}>
            <Input
              id={fieldId + '-name'}
              aria-label="风扇显示名称"
              value={draft.Name}
              maxLength={60}
              onChange={(e) => onPatch({ Name: e.target.value })}
            />
          </Form.Item>
          {known && !fixedRole && roleField}
          <Form.Item label="转速传感器" htmlFor={fieldId + '-rpm'}>
            <Select
              id={fieldId + '-rpm'}
              value={draft.RpmId ?? channel.DefaultRpmId ?? ''}
              aria-label={prefix + '转速传感器'}
              onChange={(RpmId) => onPatch({ RpmId })}
              options={[
                { value: '', label: '不显示转速' },
                ...snapshot.Snapshot.Sensors.filter((s) => s.Kind === 'Fan').map((s) => ({
                  value: s.Id,
                  label: s.Device + ' · ' + s.Name,
                })),
              ]}
            />
          </Form.Item>
          {role === 'GPU' && <p>高温时显卡驱动仍可提高转速。需要低负载停转时请选择原设置。</p>}
          <Typography.Text type="secondary">
            {channel.Device} · {channel.Id}
          </Typography.Text>
        </Form>
      </Modal>
    </section>
  );
}
