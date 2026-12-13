import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemoSnapshot } from '../../src/features/fans/api/demoData.ts';
import { createNativeGateway } from '../../src/features/fans/api/nativeGateway.ts';
import { createFanController } from '../../src/features/fans/controller.ts';
import { FakeGateway, FakePort, FakeScheduler, memoryModePreference, reply } from './helpers.ts';

test('reconnect sends a service recovery request, shares repeated clicks and waits for fresh telemetry', async () => {
  const first = new FakeGateway();
  const second = new FakeGateway();
  second.autoReconnect = false;
  const scheduler = new FakeScheduler();
  let calls = 0;
  const controller = createFanController(
    async () => (++calls === 1 ? first : second),
    memoryModePreference(),
    scheduler,
  );
  await controller.start();
  const old = createDemoSnapshot(new Date(scheduler.now()).toISOString());
  first.publish(old);
  scheduler.advance(10000);
  const pending = controller.reconnect();
  assert.equal(controller.reconnect(), pending);
  await Promise.resolve();
  assert.equal(calls, 2);
  assert.deepEqual(second.requests, [{ Action: 'reconnect' }]);
  assert.equal(controller.getSnapshot().connection.kind, 'reconnecting');
  assert.equal(await controller.release(), false);
  second.complete(reply());
  await pending;
  assert.notEqual(controller.getSnapshot().connection.kind, 'ready');
  second.publish(old);
  assert.equal(controller.getSnapshot().connection.kind, 'stale');
  second.publish(createDemoSnapshot(new Date(scheduler.now()).toISOString()));
  assert.equal(controller.getSnapshot().connection.kind, 'ready');
  assert.equal(second.requests.length, 1, 'recovery must not automatically reapply fan settings');
  controller.stop();
});

test('a failed service recovery stays visible and can be retried without replaying controls', async () => {
  const gateways = [new FakeGateway(), new FakeGateway(), new FakeGateway()];
  const failing = gateways[1];
  assert.ok(failing);
  failing.autoReconnect = false;
  let calls = 0;
  const controller = createFanController(async () => {
    const gateway = gateways[calls++];
    assert.ok(gateway);
    return gateway;
  }, memoryModePreference());
  await controller.start();
  const pending = controller.reconnect();
  await Promise.resolve();
  failing.complete(reply({ Success: false, Message: '旧服务尚未完成恢复和退出' }));
  await pending;
  assert.deepEqual(controller.getSnapshot().connection, {
    kind: 'failed',
    message: '旧服务尚未完成恢复和退出',
  });
  await controller.reconnect();
  assert.equal(calls, 3);
  assert.deepEqual(gateways[2]?.requests, [{ Action: 'reconnect' }]);
  controller.stop();
});

test('worker exit invalidates the connection immediately and rejects pending requests once', async () => {
  const port = new FakePort();
  const scheduler = new FakeScheduler();
  const gateway = createNativeGateway(port, scheduler);
  const controller = createFanController(async () => gateway, memoryModePreference(), scheduler);
  const start = controller.start();
  await Promise.resolve();
  port.emit(reply({ Id: port.requestId(0) }));
  await start;
  port.emit(createDemoSnapshot(new Date(scheduler.now()).toISOString()));
  const operation = controller.release();
  const message = '风扇服务意外退出，之前的风扇状态无法确认';
  port.emit({ Type: 'service-error', Message: message });
  assert.deepEqual(controller.getSnapshot().connection, { kind: 'failed', message });
  assert.equal(await operation, false);
  assert.equal(controller.getSnapshot().busy, null);
  assert.equal(await controller.applyPlan([]), false);
  controller.stop();
  assert.equal(scheduler.tasks.size, 0);
});

test('an interrupted service reconnects automatically, with bounded retries and no control replay', async () => {
  const scheduler = new FakeScheduler();
  const clients: FakeGateway[] = [];
  const controller = createFanController(
    async () => {
      const client = new FakeGateway();
      client.autoReconnect = false;
      clients.push(client);
      return client;
    },
    memoryModePreference(),
    scheduler,
  );
  await controller.start();
  clients[0]?.publish(createDemoSnapshot(new Date(scheduler.now()).toISOString()));
  clients[0]?.publish({ Type: 'service-error', Message: '服务断开' });
  for (let i = 1; i <= 3; i++) {
    scheduler.advance(65000);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const client = clients[i];
    assert.ok(client);
    assert.deepEqual(client.requests, [{ Action: 'reconnect' }]);
    client.complete(reply({ Success: false, Message: '服务暂不可用' }));
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  scheduler.advance(3600000);
  assert.equal(clients.length, 4);
  assert.equal(controller.getSnapshot().connection.kind, 'failed');
  const manual = controller.reconnect();
  await Promise.resolve();
  clients[4]?.publish(createDemoSnapshot(new Date(scheduler.now()).toISOString()));
  clients[4]?.complete(reply());
  await manual;
  assert.equal(controller.getSnapshot().connection.kind, 'ready');
  controller.stop();
  assert.equal(scheduler.tasks.size, 0);
});

test('a stalled stream recovers after a silent handshake and transient delays leave the worker alone', async () => {
  const scheduler = new FakeScheduler();
  const clients: FakeGateway[] = [];
  const controller = createFanController(
    async () => {
      const client = new FakeGateway();
      clients.push(client);
      return client;
    },
    memoryModePreference(),
    scheduler,
  );
  await controller.start();
  clients[0]?.publish(createDemoSnapshot(new Date(scheduler.now()).toISOString()));
  scheduler.advance(8000);
  clients[0]?.publish(createDemoSnapshot(new Date(scheduler.now()).toISOString()));
  assert.equal(clients.length, 1);
  scheduler.advance(12000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(clients[1]?.requests, [{ Action: 'reconnect' }]);
  scheduler.advance(30000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  clients[2]?.publish(createDemoSnapshot(new Date(scheduler.now()).toISOString()));
  assert.equal(controller.getSnapshot().connection.kind, 'ready');
  controller.stop();
});

test('the first sample cannot enable commands until the startup resume is acknowledged', async () => {
  const port = new FakePort();
  const scheduler = new FakeScheduler();
  const gateway = createNativeGateway(port, scheduler);
  const controller = createFanController(async () => gateway, memoryModePreference(), scheduler);
  const starting = controller.start();
  await Promise.resolve();
  const sample = createDemoSnapshot(new Date(scheduler.now()).toISOString());
  port.emit(sample);
  assert.equal(controller.getSnapshot().connection.kind, 'connecting');
  assert.equal(await controller.applyMode('静音'), false);
  assert.equal(port.sent.length, 1);
  sample.Snapshot.CoolingMode = '强冷';
  port.emit(sample);
  port.emit(reply({ Id: port.requestId(0) }));
  await starting;
  assert.equal(controller.getSnapshot().connection.kind, 'ready');
  assert.equal(controller.getSnapshot().snapshot?.Snapshot.CoolingMode, '强冷');
  assert.equal(controller.getSnapshot().history.gpu.length, 1);
  controller.stop();
});
