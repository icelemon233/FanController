import assert from 'node:assert/strict';
import test from 'node:test';
import { createWindowControls, getDesktopPort } from '../../src/platform/desktop.ts';

test('Electron subscription cleanup survives the preload function boundary', () => {
  const previous = Reflect.get(globalThis, 'window');
  const sent: unknown[] = [];
  let receive: ((event: { data: unknown }) => void) | undefined;
  let subscriptions = 0;
  let removals = 0;
  Reflect.set(globalThis, 'window', {
    fanController: {
      postMessage: (message: unknown) => sent.push(message),
      subscribe: (listener: (event: { data: unknown }) => void) => {
        subscriptions++;
        receive = listener;
        return () => {
          removals++;
        };
      },
    },
  });
  try {
    const port = getDesktopPort();
    assert.ok(port);
    const messages: unknown[] = [];
    const listener = (event: { data: unknown }) => {
      messages.push(event.data);
    };
    const controls = createWindowControls(port);
    const states: boolean[] = [];
    const offWindow = controls.subscribeWindowState((_, visible) => states.push(visible));
    const offCaption = controls.subscribeCaptionHover(() => assert.fail('Unexpected hover'));
    port.addEventListener('message', listener);
    port.addEventListener('message', listener);
    receive?.({ data: { Type: 'snapshot' } });
    port.postMessage({ Type: 'command', Action: 'ready' });
    port.removeEventListener('message', listener);
    port.removeEventListener('message', listener);
    assert.equal(subscriptions, 1);
    assert.equal(removals, 0);
    offCaption();
    receive?.({ data: { Type: 'window-state', Message: 'normal', Visible: false } });
    assert.deepEqual(states, [false]);
    offWindow();
    assert.equal(removals, 1);
    assert.deepEqual(messages, [{ Type: 'snapshot' }]);
    assert.equal(sent.length, 1);
    port.addEventListener('message', listener);
    assert.equal(subscriptions, 2);
    port.removeEventListener('message', listener);
    assert.equal(removals, 2);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Reflect.set(globalThis, 'window', previous);
  }
});
