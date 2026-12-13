import { Alert, Button } from 'antd';
import { useFanControl } from './FanControlProvider.tsx';

export function ConnectionNotice() {
  const { state, controller } = useFanControl();
  if (state.connection.kind === 'ready' || state.connection.kind === 'connecting') return null;
  const reconnecting = state.connection.kind === 'reconnecting';
  return (
    <Alert
      showIcon
      data-testid="connection-notice"
      type={reconnecting ? 'info' : state.connection.kind === 'failed' ? 'error' : 'warning'}
      title={
        reconnecting
          ? '正在重新连接风扇服务'
          : state.connection.kind === 'failed'
            ? '风扇服务连接失败'
            : '未收到风扇服务的最新读数'
      }
      description={
        reconnecting
          ? '正在等待新读数。需要重启服务时，会先恢复风扇原设置。'
          : state.connection.kind === 'failed'
            ? state.connection.message
            : '当前显示上次读数。连接恢复后可继续调节风扇。'
      }
      action={
        <Button
          data-testid="reconnect-worker"
          loading={reconnecting}
          disabled={Boolean(state.busy) || reconnecting}
          onClick={() => {
            void controller.reconnect();
          }}
        >
          {reconnecting ? '正在重新连接' : '重新连接'}
        </Button>
      }
    />
  );
}
