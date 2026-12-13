import { Alert, Card, Empty, Input, Select, Space, Table, Typography } from 'antd';
import { useState } from 'react';
import { useFanControl } from './FanControlProvider.tsx';
import { dateValue, gpuName, type Sensor } from './model.ts';

const kindLabels: Record<string, string> = {
  Temperature: '温度',
  Fan: '转速',
  Control: '输出',
  Load: '负载',
  Voltage: '电压',
};

export default function FanSensors() {
  const { state } = useFanControl();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const frame = state.snapshot?.Snapshot;
  if (!frame) return null;
  const connected = state.connection.kind === 'ready';
  const sensors = frame.Sensors.filter(
    (sensor) =>
      (kind === 'all' || sensor.Kind === kind) &&
      `${sensor.Device} ${sensor.Name}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <div className="hardware-summary">
        {[
          ['处理器', frame.Cpu],
          ['显卡', gpuName(frame)],
          ['主板', frame.Board],
        ].map(([label, value]) => (
          <div key={label}>
            <Typography.Text type="secondary">{label}</Typography.Text>
            <Typography.Text className="hardware-name">{value || '未识别设备'}</Typography.Text>
          </div>
        ))}
      </div>
      {frame.ControlEvents?.length ? (
        <details className="control-log">
          <summary>调节记录</summary>
          <ol>
            {frame.ControlEvents.map(({ time, message }) => (
              <li key={time + message}>
                <time dateTime={time}>
                  {new Date(time).toLocaleString('zh-CN', {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    hour12: false,
                  })}
                </time>
                <span>{message}</span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <Card className="sensor-workbench">
        <div className="workbench-heading">
          <Space size={12}>
            <Typography.Title level={4}>传感器</Typography.Title>
            <Typography.Text type="secondary">
              {sensors.length} / {frame.Sensors.length}
            </Typography.Text>
          </Space>
          <Space wrap size={12}>
            <Input
              aria-label="搜索传感器"
              placeholder="搜索名称或设备"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              allowClear
            />
            <Select
              aria-label="传感器类型"
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: '全部类型' },
                ...[...new Set(frame.Sensors.map((sensor) => sensor.Kind))].map((value) => ({
                  value,
                  label: kindLabels[value] ?? value,
                })),
              ]}
            />
          </Space>
        </div>
        <Table<Sensor>
          size="small"
          rowKey="Id"
          pagination={false}
          scroll={{ x: 540 }}
          dataSource={sensors}
          locale={{
            emptyText: (
              <Empty description={frame.Sensors.length ? '没有匹配的传感器' : '未检测到传感器'} />
            ),
          }}
          columns={[
            { title: '名称', dataIndex: 'Name' },
            { title: '设备', dataIndex: 'Device', ellipsis: true },
            {
              title: '类型',
              width: '16%',
              dataIndex: 'Kind',
              render: (value: string) => kindLabels[value] ?? value,
            },
            {
              width: '23%',
              title: connected ? '当前读数' : '读数已暂停',
              key: 'value',
              align: 'right',
              render: (_, sensor) => {
                const age = dateValue(frame.Time) - dateValue(sensor.Time);
                if (
                  !connected ||
                  sensor.Value === null ||
                  !Number.isFinite(sensor.Value) ||
                  !Number.isFinite(age) ||
                  age > 3000 ||
                  age < -1000
                )
                  return <Typography.Text type="secondary">—</Typography.Text>;
                const unit =
                  sensor.Kind === 'Fan'
                    ? 'RPM'
                    : sensor.Kind === 'Temperature'
                      ? '°C'
                      : sensor.Kind === 'Voltage'
                        ? 'V'
                        : '%';
                return (
                  <span className="tabular-number">
                    {sensor.Value.toFixed(sensor.Kind === 'Fan' ? 0 : 1)} {unit}
                  </span>
                );
              },
            },
          ]}
        />
        <div className="workbench-footer">
          <Typography.Text type="secondary">
            主板访问：
            {frame.Demo
              ? '演示环境'
              : frame.Administrator && frame.PawnIoInstalled
                ? '已启用'
                : '未启用'}
          </Typography.Text>
        </div>
      </Card>
      {[...new Set(frame.Notices)]
        .filter((notice) => !notice.startsWith('主板未授权。'))
        .map((notice) => (
          <Alert key={notice} type="info" showIcon title={notice} />
        ))}
    </>
  );
}
