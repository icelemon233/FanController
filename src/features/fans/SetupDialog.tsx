import { Alert, Modal, Typography } from 'antd';
import { Check, KeyRound, Package } from 'lucide-react';
import { useFanControl } from './FanControlProvider.tsx';

export default function SetupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, controller } = useFanControl();
  const installed = state.snapshot?.Snapshot.PawnIoInstalled;
  const busy = Boolean(state.busy);
  return (
    <Modal
      className="setup-dialog"
      title="本次主板访问"
      open={open}
      width={520}
      centered
      onCancel={onClose}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: !busy }}
      okText={installed ? '请求授权' : '开始设置'}
      cancelText="取消"
      confirmLoading={state.busy === 'enableMotherboard'}
      cancelButtonProps={{ disabled: busy }}
      okButtonProps={{ disabled: busy || state.connection.kind !== 'ready' }}
      onOk={async () => {
        if (await controller.enableMotherboard()) onClose();
      }}
    >
      <Typography.Paragraph>
        检测 CPU 和机箱风扇需要管理员授权。只调节支持的显卡风扇可跳过此步。
      </Typography.Paragraph>
      <div className="setup-step">
        <Package size={20} aria-hidden="true" />
        <div>
          <Typography.Text strong>PawnIO 硬件组件</Typography.Text>
          <Typography.Text type="secondary">
            {installed ? '已安装' : '将下载官方安装器，请按提示完成安装'}
          </Typography.Text>
        </div>
        {installed && <Check size={18} aria-label="已安装" />}
      </div>
      <div className="setup-step">
        <KeyRound size={20} aria-hidden="true" />
        <div>
          <Typography.Text strong>Windows 管理员授权</Typography.Text>
          <Typography.Text type="secondary">仅本次运行有效，下次启动仍使用普通权限</Typography.Text>
        </div>
      </div>
      <Alert type="info" showIcon title="完成后会重新检测风扇。" />
    </Modal>
  );
}
