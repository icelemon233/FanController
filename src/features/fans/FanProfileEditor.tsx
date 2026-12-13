import { Alert, Button, Collapse, Form, Input, Radio, Select, Typography } from 'antd';
import { useId } from 'react';
import { NumberInput } from '../../components/NumberInput.tsx';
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
  const fieldId = useId();
  const role = draft.Role ?? 'Unknown';
  const known = role !== 'Unknown' && role !== 'Pump';
  const editable = !busy && included;
  const fixedRole = channel.Group === 'GPU' || /pump|水泵/i.test(channel.Name);
  const prefix = scope === 'plan' ? '方案' : '单组';
  const rpm = connected ? rpmFor(channel, snapshot) : null;
  const temperature = connected ? readSourceTemperature(snapshot.Snapshot, draft.Source) : null;
  const { floor, ceiling, fixed } = outputRange(draft, channel);
  const roleField = (
    <Form.Item label="风扇用途" htmlFor={`${fieldId}-role`}>
      <Select
        id={`${fieldId}-role`}
        aria-label="风扇用途"
        data-testid={`${scope}-role-${channel.Id}`}
        value={role}
        disabled={busy || fixedRole}
        onChange={onRole}
        options={(fixedRole ? [role] : (['Unknown', 'CPU', 'Case', 'Pump'] as const)).map(
          (value) => ({ value, label: roleLabels[value] }),
        )}
      />
    </Form.Item>
  );
  return (
    <section className="profile-editor" aria-label={`${draft.Name}参数`}>
      <div className="profile-heading">
        <Typography.Title level={4}>{draft.Name || channel.Name}</Typography.Title>
        <Typography.Text type="secondary" className="tabular-number">
          {temperature === null ? '—' : Math.round(temperature)}°C ·{' '}
          {rpm === null ? '—' : Math.round(rpm)} RPM ·{' '}
          {connected ? (channel.Owned ? '调节中' : '原设置') : '待读数'}
        </Typography.Text>
      </div>
      {!known && (
        <>
          <Alert
            type="info"
            showIcon
            title={role === 'Pump' ? '水泵保留原设置' : '先按实际接线确认风扇用途'}
          />
          <Form layout="vertical" requiredMark={false}>
            {roleField}
          </Form>
        </>
      )}
      {scope === 'plan' && !included && known && (
        <Alert
          type="info"
          title={
            channel.Owned
              ? '未参与方案，应用后将恢复这组风扇的原设置'
              : '勾选后可编辑，未勾选的风扇将排除在预设之外。'
          }
        />
      )}
      {role === 'GPU' && included && draft.Mode !== 0 && !draft.Excluded && (
        <Alert type="warning" showIcon title="显卡驱动仍可在高温时提速。低负载停转需使用原设置。" />
      )}
      {known && included && (
        <Form layout="vertical" requiredMark={false} disabled={!editable} className="profile-form">
          <div className="profile-mode-row">
            <Form.Item label="控制方式">
              <Radio.Group
                aria-label={`${prefix}控制方式`}
                value={scope === 'single' && draft.Excluded ? 'exclude' : draft.Mode}
                onChange={(event) =>
                  onPatch(controlChoice(draft, event.target.value, channel, snapshot))
                }
                optionType="button"
                options={[
                  { value: 2, label: '温度曲线', disabled: !known },
                  { value: 1, label: '固定输出', disabled: !known },
                  ...(scope === 'single'
                    ? [
                        { value: 0, label: '原设置' },
                        { value: 'exclude', label: '排除' },
                      ]
                    : []),
                ]}
              />
            </Form.Item>
            {draft.Mode === 2 && (
              <Form.Item label="温度来源" htmlFor={`${fieldId}-source`}>
                <Select
                  id={`${fieldId}-source`}
                  aria-label={`${prefix}温度来源`}
                  value={draft.Source}
                  onChange={(Source) => onPatch({ Source })}
                  options={[
                    { value: 'group/cpu', label: 'CPU 最高温度' },
                    { value: 'group/gpu', label: 'GPU 温度（优先核心）' },
                    { value: 'group/mix', label: 'CPU / GPU 较高温度（两者都需可用）' },
                    ...snapshot.Snapshot.Sensors.filter(
                      (sensor) => sensor.Kind === 'Temperature',
                    ).map((sensor) => ({
                      value: sensor.Id,
                      label: `${sensor.Device} · ${sensor.Name}`,
                    })),
                  ]}
                />
              </Form.Item>
            )}
          </div>
          {draft.Mode === 2 && known && (
            <div className="profile-curve">
              <div className="curve-heading">
                <Typography.Text type="secondary">输出 %</Typography.Text>
                <Button size="small" disabled={!editable} onClick={onUseQuiet}>
                  使用安静起点
                </Button>
              </div>
              <CurveEditor
                points={draft.Points}
                minimum={floor}
                maximum={ceiling}
                disabled={!editable}
                onChange={(Points) => onPatch({ Points })}
              />
            </div>
          )}
          {draft.Mode === 0
            ? scope === 'single' &&
              known && (
                <Alert
                  type="info"
                  title={
                    draft.Excluded
                      ? '应用后恢复原设置，安静、自动和冷却都将跳过这组风扇。'
                      : '应用后恢复原设置，下次选择散热模式时仍可接管。'
                  }
                />
              )
            : known && (
                <div className="profile-parameters">
                  <Form.Item
                    label="最低输出"
                    extra={
                      floor !== draft.Minimum ? (
                        <Typography.Text type="warning">硬件限制为 {floor}%</Typography.Text>
                      ) : undefined
                    }
                    htmlFor={`${fieldId}-minimum`}
                  >
                    <NumberInput
                      id={`${fieldId}-minimum`}
                      aria-label={`${prefix}最低输出`}
                      value={draft.Minimum}
                      min={20}
                      max={100}
                      precision={0}
                      suffix="%"
                      onChange={(Minimum) => {
                        if (Minimum !== null) onPatch({ Minimum });
                      }}
                    />
                  </Form.Item>
                  {draft.Mode === 1 ? (
                    <Form.Item
                      label="固定输出"
                      htmlFor={`${fieldId}-manual`}
                      extra={
                        draft.Manual !== fixed ? (
                          <Typography.Text type="warning" role="status">
                            实际目标 {fixed}%
                          </Typography.Text>
                        ) : undefined
                      }
                    >
                      <NumberInput
                        id={`${fieldId}-manual`}
                        aria-label="固定输出百分比"
                        value={draft.Manual}
                        min={0}
                        max={100}
                        precision={0}
                        suffix="%"
                        onChange={(Manual) => {
                          if (Manual !== null) onPatch({ Manual });
                        }}
                      />
                    </Form.Item>
                  ) : (
                    <>
                      <Form.Item label="升温平滑">
                        <NumberInput
                          aria-label={`${prefix}升温平滑`}
                          value={draft.RiseSeconds ?? 0}
                          min={0}
                          max={30}
                          suffix="秒"
                          onChange={(RiseSeconds) => onPatch({ RiseSeconds })}
                        />
                      </Form.Item>
                      <Form.Item label="降温平滑">
                        <NumberInput
                          aria-label={`${prefix}降温平滑`}
                          value={draft.FallSeconds ?? 0}
                          min={0}
                          max={120}
                          suffix="秒"
                          onChange={(FallSeconds) => onPatch({ FallSeconds })}
                        />
                      </Form.Item>
                    </>
                  )}
                </div>
              )}
        </Form>
      )}
      <Collapse
        className="profile-details"
        items={[
          {
            key: 'details',
            label: '名称、用途与转速映射',
            children: (
              <Form layout="vertical" requiredMark={false} disabled={busy}>
                <Form.Item label="显示名称" htmlFor={`${fieldId}-name`}>
                  <Input
                    id={`${fieldId}-name`}
                    aria-label="风扇显示名称"
                    value={draft.Name}
                    maxLength={60}
                    onChange={(event) => onPatch({ Name: event.target.value })}
                  />
                </Form.Item>
                {known && roleField}
                <Form.Item label="转速传感器" htmlFor={`${fieldId}-rpm`}>
                  <Select
                    id={`${fieldId}-rpm`}
                    aria-label={`${prefix}转速传感器`}
                    value={draft.RpmId ?? ''}
                    onChange={(RpmId) => onPatch({ RpmId })}
                    options={[
                      { value: '', label: '不显示转速' },
                      ...snapshot.Snapshot.Sensors.filter((sensor) => sensor.Kind === 'Fan').map(
                        (sensor) => ({
                          value: sensor.Id,
                          label: `${sensor.Device} · ${sensor.Name}`,
                        }),
                      ),
                    ]}
                  />
                </Form.Item>
                <Typography.Text type="secondary">
                  {channel.Device} · 通道 {channel.Id}
                </Typography.Text>
              </Form>
            ),
          },
        ]}
      />
    </section>
  );
}
