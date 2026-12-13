const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { validateCommand, trustedSender, developmentServer } = require('../../desktop/protocol.cjs');
const { validRequest } = require('../../desktop/maintenance.cjs');

test('desktop commands keep window actions separate from the hardware allowlist', () => {
  const ready = { Type: 'command', Id: 'ui-1', Action: 'ready' };
  assert.equal(validateCommand(ready), ready);
  assert.doesNotThrow(() => validateCommand({ Type: 'command', Id: '', Action: 'close' }));
  assert.doesNotThrow(() =>
    validateCommand({ Type: 'command', Action: 'theme', Message: 'dark', Mode: 'system' }),
  );
  assert.doesNotThrow(() =>
    validateCommand({ Type: 'command', Action: 'closeBehavior', Message: 'tray' }),
  );
  for (const command of [
    { Type: 'command', Id: '', Action: 'apply' },
    { Type: 'command', Id: 'ui-1', Action: 'shutdown' },
    { Type: 'command', Id: 'ui-1', Action: 'run', Message: 'cmd.exe' },
    { Type: 'command', Id: '', Action: 'theme', Mode: 'invalid' },
    { Type: 'command', Id: '', Action: 'closeBehavior', Message: 'terminate' },
    { Type: 'command', Id: 'ui-1', Action: 'apply', Profile: { Name: 'x'.repeat(262144) } },
  ])
    assert.throws(() => validateCommand(command));
});

test('only unpackaged development can load the configured loopback page', () => {
  assert.equal(developmentServer('http://127.0.0.1:5173/', false), 'http://127.0.0.1:5173');
  assert.equal(developmentServer('https://example.com', true), undefined);
  for (const value of [
    'https://127.0.0.1:5173',
    'http://localhost:5173',
    'http://u:p@127.0.0.1:5173',
    'http://127.0.0.1:5173/path',
    'http://127.0.0.1:5173/?secret=1',
  ])
    assert.throws(() => developmentServer(value, false));
});

test('IPC accepts the owned main frame and rejects other windows and subframes', () => {
  const mainFrame = {};
  const webContents = { mainFrame };
  const window = { webContents, isDestroyed: () => false };
  assert.equal(trustedSender({ sender: webContents, senderFrame: mainFrame }, window), true);
  assert.equal(trustedSender({ sender: webContents, senderFrame: {} }, window), false);
  assert.equal(trustedSender({ sender: {}, senderFrame: mainFrame }, window), false);
});

test('maintenance requests bind product, process, nonce and freshness', () => {
  const request = {
    schema: 1,
    product: 'FanController',
    pid: process.pid,
    action: 'exit',
    nonce: randomUUID(),
    updatedAt: new Date().toISOString(),
  };
  assert.equal(validRequest(request, process.pid), true);
  assert.equal(validRequest({ ...request, product: 'NetworkToolbox' }, process.pid), false);
  assert.equal(validRequest(request, process.pid + 1), false);
  assert.equal(validRequest({ ...request, nonce: 'invalid' }, process.pid), false);
  assert.equal(
    validRequest(
      { ...request, updatedAt: new Date(Date.now() - 60000).toISOString() },
      process.pid,
    ),
    false,
  );
});

test('malformed native frames never reach the tray or control history', () => {
  const { decodeMessage } = require('../../desktop/native-client.cjs');
  const frame = {
    Type: 'snapshot',
    Snapshot: { Time: new Date().toISOString(), Channels: [], Sensors: [] },
    Profiles: [],
    Recommendations: [],
  };
  assert.deepEqual(decodeMessage(JSON.stringify(frame)), frame);
  for (const data of [
    null,
    {},
    { Type: 'reply' },
    { ...frame, Profiles: [null] },
    { ...frame, Recommendations: [{ Id: 'abc', Eligible: 1 }] },
  ])
    assert.throws(() => decodeMessage(JSON.stringify(data)));
});
