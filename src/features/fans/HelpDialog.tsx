import { Modal, Tabs, Typography } from 'antd';

export default function HelpDialog({
  tab,
  onClose,
}: {
  tab: 'control' | 'protection';
  onClose: () => void;
}) {
  return (
    <Modal
      title="使用帮助"
      open
      onCancel={onClose}
      onOk={onClose}
      cancelButtonProps={{ style: { display: 'none' } }}
      okText="关闭"
      width={620}
      centered
      className="help-dialog"
    >
      <Tabs
        defaultActiveKey={tab}
        items={[
          {
            key: 'control',
            label: '调节风扇',
            children: (
              <div className="help-copy">
                <Typography.Paragraph>
                  <strong>一键调节</strong>
                  　在概览选择安静、自动或冷却后立即生效。只调节温度可用、用途明确且未排除的风扇，水泵保留原设置。
                </Typography.Paragraph>
                <Typography.Paragraph>
                  <strong>首页轮盘</strong>　拖动轮盘预览手动输出，点“应用”才会调节首页这组风扇。按
                  Esc 取消。可在设置中关闭轮盘音效。
                </Typography.Paragraph>
                <Typography.Paragraph>
                  <strong>自定义</strong>
                  　点击风扇旁的“调节”可单独设置。需要一起调节多组时，打开“自定义方案”，勾选风扇并预览后再应用。未勾选的风扇将恢复原设置并被排除。
                </Typography.Paragraph>
                <Typography.Paragraph>
                  <strong>曲线</strong>
                  　拖动节点或输入数值。虚线标记最低输出，应以风扇能稳定运转为准。升温和降温平滑可减少频繁变速，设为
                  0 秒时直接响应。
                </Typography.Paragraph>
                <Typography.Paragraph type="secondary">
                  目标输出是控制请求，实际转速以 RPM
                  读数为准。同一硬件接口上的多个风扇无法分别调节。
                </Typography.Paragraph>
              </div>
            ),
          },
          {
            key: 'protection',
            label: '保护与退出',
            children: (
              <div className="help-copy">
                <Typography.Paragraph>
                  <strong>高温保护</strong>　CPU 达到 90°C、GPU 核心达到 90°C 或热点达到
                  105°C，或必要温度失效时，受影响的已接管风扇会请求最高输出。CPU
                  高温不会单独触发独立显卡全速。
                </Typography.Paragraph>
                <Typography.Paragraph>
                  <strong>显卡风扇</strong>
                  　首页百分比是显卡输出下限。安静模式优先按核心温度调节，52°C
                  以内沿用最低输出。实际转速还受驱动温度曲线影响。如需低负载停转，请恢复显卡原设置。选择“排除”可让后续预设跳过这组风扇。
                </Typography.Paragraph>
                <Typography.Paragraph>
                  <strong>后台运行</strong>
                  　最小化保留在任务栏，关闭窗口默认进入托盘。退出前会恢复已接管风扇的原设置，若恢复失败，应用会保持运行。
                </Typography.Paragraph>
                <Typography.Paragraph type="secondary">
                  启动时默认继续上次调节。手动恢复原设置后，下次启动不会自动接管。强制结束服务、驱动故障或断电可能导致无法恢复。
                </Typography.Paragraph>
              </div>
            ),
          },
        ]}
      />
    </Modal>
  );
}
