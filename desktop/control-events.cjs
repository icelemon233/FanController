const limit = 30;

function createControlEvents(saved = []) {
  const events = Array.isArray(saved)
    ? saved
        .filter(
          (item) =>
            Number.isFinite(Date.parse(item?.time)) &&
            typeof item.message === 'string' &&
            item.message.length <= 300,
        )
        .slice(0, limit)
    : [];
  const last = new Map();
  let interrupted = false;
  let waiting = false;

  function record(message) {
    events.unshift({ time: new Date().toISOString(), message: message.slice(0, 300) });
    events.length = Math.min(events.length, limit);
  }

  function temperatures(frame) {
    const peaks = new Map();
    for (const sensor of frame.Sensors) {
      if (
        sensor.Kind !== 'Temperature' ||
        !['CPU', 'GPU'].includes(sensor.Group) ||
        !Number.isFinite(sensor.Value) ||
        sensor.Value <= 0 ||
        sensor.Value > 150
      )
        continue;
      const label =
        sensor.Group === 'GPU' && /hot ?spot|热点|junction/i.test(sensor.Name)
          ? '热点'
          : sensor.Group;
      peaks.set(label, Math.max(sensor.Value, peaks.get(label) ?? 0));
    }
    return Array.from(peaks, ([key, value]) => `${key} ${Math.round(value)}°C`).join(' · ');
  }

  function update(message) {
    const before = events[0];
    if (message.Type === 'service-error' && !interrupted) {
      interrupted = true;
      record('风扇服务连接中断');
    }
    if (message.Type === 'snapshot') {
      const frame = message.Snapshot;
      if (interrupted) {
        record('风扇服务已重新连接');
        interrupted = false;
      }
      const pending = message.RecoveryPending === true;
      if (pending !== waiting) {
        waiting = pending;
        if (pending) record('正在等待风扇通道和温度就绪');
        else if (frame.Channels.some((channel) => channel.Owned && channel.ActiveProfile))
          record('设备已就绪，已恢复调节');
        else record(frame.HasLastPlan ? '未恢复调节，请检查风扇通道和温度' : '已取消恢复');
      }
      for (const channel of frame.Channels) {
        const kind = channel.Error
          ? '控制异常'
          : /保护|满速温度|驱动曲线已恢复/.test(channel.Status)
            ? channel.Status
            : channel.Owned && channel.Target >= 90
              ? '高输出'
              : null;
        const previous = last.get(channel.Id);
        if (previous === kind) continue;
        last.set(channel.Id, kind);
        const label = channel.Group === 'GPU' ? '显卡风扇' : channel.Name;
        if (kind) {
          const value = Number.isFinite(channel.Target) ? `目标 ${channel.Target}%` : '';
          record([label, kind, value, temperatures(frame)].filter(Boolean).join(' · '));
        } else if (previous && previous !== '驱动曲线已恢复') {
          record(label + (channel.Owned ? ' · 恢复常规调节' : ' · 已停止接管'));
        }
      }
      if (events.length) frame.ControlEvents = events.slice();
    }
    return before !== events[0] ? events.slice() : undefined;
  }
  return { update };
}

module.exports = { createControlEvents };
