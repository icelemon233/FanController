import { App } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export type DraftGuard = (action: () => void) => void;

export function useDraftClose(
  value: unknown,
  busy: boolean,
  onClose: () => void,
  registerGuard?: (guard: DraftGuard | null) => void,
) {
  const { modal } = App.useApp();
  const initial = useRef(JSON.stringify(value));
  const confirming = useRef(false);
  const exitApproved = useRef(false);
  const dirty = JSON.stringify(value) !== initial.current;
  const latest = useRef({ busy, dirty, onClose });
  latest.current = { busy, dirty, onClose };
  const close = useCallback(
    (action: () => void, exiting = false) => {
      if (latest.current.busy || confirming.current) return;
      if (!latest.current.dirty) {
        action();
        return;
      }
      confirming.current = true;
      modal.confirm({
        title: '放弃未应用的修改？',
        content: '风扇仍使用当前设置。放弃后，本次编辑的参数不会保存。',
        okText: '放弃修改',
        cancelText: '继续编辑',
        focusable: { autoFocusButton: 'cancel' },
        onOk: () => {
          if (exiting) exitApproved.current = true;
          action();
          if (exiting) window.dispatchEvent(new Event('fancontroller-exit-approved'));
        },
        afterClose: () => {
          confirming.current = false;
        },
      });
    },
    [modal],
  );
  useLayoutEffect(() => {
    registerGuard?.(close);
    return () => registerGuard?.(null);
  }, [close, registerGuard]);
  useEffect(() => {
    const inspect = (event: Event) => {
      if (latest.current.busy || latest.current.dirty) event.preventDefault();
    };
    const guard = (event: Event) => {
      if (exitApproved.current) return;
      if (latest.current.busy || latest.current.dirty) {
        event.preventDefault();
        close(() => latest.current.onClose(), true);
      }
    };
    window.addEventListener('fancontroller-before-exit', guard);
    window.addEventListener('cinna-maintenance-query', inspect);
    return () => {
      window.removeEventListener('fancontroller-before-exit', guard);
      window.removeEventListener('cinna-maintenance-query', inspect);
    };
  }, [close]);
  return { dirty, requestLeave: close, close: () => close(onClose) };
}
