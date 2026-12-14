import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { NativeClient } = require('../desktop/native-client.cjs');
const root = path.resolve(import.meta.dirname, '..');
const native = path.join(root, 'native/publish');
const data = path.join(root, '.runtime', `bridge-${randomUUID()}`);
await fs.mkdir(data, { recursive: true });
// The worker deliberately ignores a caller-supplied QA directory when elevated.
// Hosted Windows agents can be administrators. Check the host before asserting
// either disk persistence or strict in-memory isolation.
const admin = execFileSync('pwsh', [
  '-NoProfile', '-NonInteractive', '-Command',
  '[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
], { encoding: 'utf8', windowsHide: true }).trim();
assert.match(admin, /^(True|False)$/);
const isolatedMemory = admin === 'True';
const profileFile = path.join(data, 'qa-profiles.json');
const checks = [];
let first;
try {
  first = new NativeClient(native, data, true);
  const errors = [];
  first.on('offline', (error) => errors.push(error.message));
  await first.ready;
  const ready = await first.request({ Type: 'command', Id: 'test-ready', Action: 'ready' });
  assert.equal(ready.Success, true);
  assert.equal(first.latest.Snapshot.Demo, true);
  assert.equal(first.healthy, true);
  assert.equal(first.latest.Snapshot.Channels.length, 4);
  assert.equal(first.latest.Snapshot.Channels.some((channel) => channel.Owned), false);
  await assert.rejects(first.assertStopped(), /仍在恢复原设置/);
  checks.push('PASS: Electron client receives real broker and simulated worker snapshots without startup control');
  const second = new NativeClient(native, data, true);
  second.on('offline', () => {});
  await assert.rejects(second.ready, { code: 'ALREADY_RUNNING' });
  checks.push('PASS: a second broker cannot acquire the same instance or start another worker');
  const motherboard = await first.request({ Type: 'command', Id: 'test-motherboard', Action: 'enableMotherboard' });
  assert.equal(motherboard.Success, true);
  assert.match(motherboard.Message, /模拟风扇/);
  const command = (client, Action, Mode, Profile) => client.request({
    Type: 'command', Id: randomUUID(), Action, Mode, Profile,
  });
  const gpu = first.latest.Snapshot.Channels.find((channel) => channel.Group === 'GPU');
  const saved = {
    Id: gpu.Id, Name: gpu.Name, Role: 'GPU', Mode: 2, Source: 'group/gpu', RpmId: gpu.DefaultRpmId,
    Minimum: 25, Manual: 50, RiseSeconds: 2, FallSeconds: 15,
    Points: [{ Temperature: 30, Duty: 26 }, { Temperature: 85, Duty: 95 }],
  };
  assert.equal((await command(first, 'apply', undefined, saved)).Success, true);
  for (const mode of ['静音', '均衡', '强冷']) {
    const result = await command(first, 'smart', mode);
    assert.equal(result.Success, true, result.Message);
    assert.equal(result.Applied, 4);
    assert.equal(first.latest.Snapshot.CoolingMode, mode);
    assert.equal(first.latest.Snapshot.Channels.every((item) => item.Owned), true);
    assert.deepEqual(first.latest.Profiles, [saved]);
  }
  assert.equal((await command(first, 'rescan')).Success, true);
  assert.equal(first.latest.Snapshot.Channels.every((item) => item.Owned), true);
  assert.equal(first.latest.Snapshot.CoolingMode, '强冷');
  const token = first.latest.Snapshot.PlanToken;
  assert.ok(token);
  if (isolatedMemory) {
    await assert.rejects(fs.stat(profileFile), { code: 'ENOENT' });
  } else {
    const persisted = JSON.parse(await fs.readFile(profileFile, 'utf8'));
    assert.equal(persisted.PlanToken, token);
    assert.equal(persisted.LastActive.length, 4);
  }
  await first.close();
  first = new NativeClient(native, data, true);
  first.on('offline', (error) => errors.push(error.message));
  await first.ready;
  await command(first, 'ready');
  assert.equal(first.latest.Snapshot.Channels.some((item) => item.Owned), false);
  if (isolatedMemory) {
    assert.equal(first.latest.Snapshot.HasLastPlan, undefined);
    assert.equal(first.latest.Snapshot.PlanToken, undefined);
    assert.deepEqual(first.latest.Profiles, []);
    assert.equal((await command(first, 'resumeLast')).Success, false);
    assert.equal((await command(first, 'apply', undefined, saved)).Success, true);
    assert.equal((await command(first, 'smart', '强冷')).Success, true);
    checks.push('PASS: an elevated demo has no file access or inherited session on restart');
  } else {
    assert.equal(first.latest.Snapshot.HasLastPlan, true);
    assert.equal(first.latest.Snapshot.PlanToken, token);
    assert.equal((await command(first, 'resumeLast')).Success, true);
    checks.push('PASS: persisted profiles and the last active plan survive a cold simulated restart');
  }
  assert.equal(first.latest.Snapshot.CoolingMode, '强冷');
  assert.equal(first.latest.Snapshot.Channels.every((item) => item.Owned), true);
  assert.deepEqual(first.latest.Profiles, [saved]);
  checks.push('PASS: all quick modes, non-destructive custom storage and rescan');
  const release = await first.request({ Type: 'command', Id: 'test-release', Action: 'release' });
  assert.equal(release.Success, true);
  assert.equal(first.latest.Snapshot.HasLastPlan, false);
  assert.equal((await command(first, 'resumeLast')).Success, false);
  assert.equal(first.latest.Snapshot.Channels.some((item) => item.Owned), false);
  assert.equal((await command(first, 'resumeSaved')).Success, true);
  assert.deepEqual(first.latest.Snapshot.Channels.filter((item) => item.Owned).map((item) => item.Id), [gpu.Id]);
  checks.push('PASS: release cancels automatic replay but never deletes the original custom GPU curve');
  checks.push('PASS: QA motherboard and release commands stay inside the simulated worker');
  await first.close();
  assert.equal(first.child.exitCode, 0);
  assert.equal(first.connected, false);
  assert.deepEqual(errors, []);
  await first.assertStopped();
  checks.push('PASS: shutdown acknowledges restoration and waits for both native processes to exit normally');
  const late = process.env.FANCONTROLLER_QA_LATE_GPU;
  process.env.FANCONTROLLER_QA_LATE_GPU = '1';
  try {
    first = new NativeClient(native, data, true);
  } finally {
    if (late === undefined) delete process.env.FANCONTROLLER_QA_LATE_GPU;
    else process.env.FANCONTROLLER_QA_LATE_GPU = late;
  }
  first.on('offline', (error) => errors.push(error.message));
  await first.ready;
  await command(first, 'ready');
  assert.ok(!first.latest.Snapshot.Channels.some((item) => item.Group === 'GPU'));
  assert.equal((await command(first, 'resumeLast')).Success, false);
  if (isolatedMemory) {
    assert.equal(Boolean(first.latest.RecoveryPending), false);
    assert.equal((await command(first, 'rescan')).Success, true);
    assert.ok(first.latest.Snapshot.Channels.some((item) => item.Id === gpu.Id));
    assert.equal(first.latest.Snapshot.Channels.some((item) => item.Owned), false);
    assert.equal((await command(first, 'apply', undefined, saved)).Success, true);
    await assert.rejects(fs.stat(profileFile), { code: 'ENOENT' });
    checks.push('PASS: elevated demo rediscovery waits for explicit control and leaves no profile file');
  } else {
    assert.equal(first.latest.RecoveryPending, true);
    const end = Date.now() + 12000;
    while (first.latest.RecoveryPending && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(Boolean(first.latest.RecoveryPending), false);
    checks.push('PASS: a GPU absent at login is rediscovered and restored by id without a second request');
  }
  assert.deepEqual(first.latest.Snapshot.Channels.filter((item) => item.Owned).map((item) => item.Id), [gpu.Id]);
  assert.deepEqual(first.latest.Profiles, [saved]);
  await first.close();
  assert.deepEqual(errors, []);
} finally {
  if (first && first.child.exitCode === null) await first.close();
}

const interrupted = new NativeClient(native, path.join(data, 'interrupted'), true);
interrupted.on('offline', () => {});
await interrupted.ready;
assert.equal((await interrupted.request({ Type: 'command', Id: 'interrupted-ready', Action: 'ready' })).Success, true);
const interruption = once(interrupted.child, 'exit');
interrupted.child.kill();
await interruption;
await interrupted.close();
const recovered = new NativeClient(native, path.join(data, 'interrupted'), true);
recovered.on('offline', () => {});
try {
  await recovered.ready;
  assert.equal((await recovered.request({ Type: 'command', Id: 'recovered-ready', Action: 'reconnect' })).Success, true);
  assert.equal(recovered.healthy, true);
} finally {
  await recovered.close();
}
checks.push('PASS: an interrupted synthetic broker can close safely and reconnect after the running guard clears');

const fixtureRecord = JSON.parse(await fs.readFile(path.join(root, 'artifacts/tests/worker-fixture.json'), 'utf8'));
const fixtureName = process.argv[2] ?? path.join(fixtureRecord.root, 'ConnectionFixture.exe');
if (fixtureName) {
  const fixture = path.join(data, 'refused-restoration');
  await fs.mkdir(fixture);
  for (const file of await fs.readdir(native)) {
    if (/\.(?:exe|dll|config)$/.test(file)) await fs.copyFile(path.join(native, file), path.join(fixture, file));
  }
  await fs.copyFile(path.resolve(fixtureName), path.join(fixture, 'FanController - 主板风扇控制.exe'));
  await fs.writeFile(path.join(fixture, 'fixture-mode.txt'), 'RefuseStop');
  const refusing = new NativeClient(fixture, path.join(fixture, 'data'), true);
  refusing.on('offline', () => {});
  try {
    await refusing.ready;
    assert.equal((await refusing.request({ Type: 'command', Id: 'refusal-ready', Action: 'ready' })).Success, true);
    await assert.rejects(refusing.close(), /尚未完成风扇恢复/);
    assert.equal(refusing.child.exitCode, null);
    assert.equal(refusing.connected, true);
    assert.equal(refusing.healthy, false);
    checks.push('PASS: refused restoration rejects exit while the broker and worker keep running');
  } finally {
    await fs.writeFile(path.join(fixture, 'cleanup.txt'), 'synthetic worker may exit');
    await refusing.close();
  }
  checks.push('PASS: a later safe shutdown can be retried after the synthetic worker finishes');
}
await fs.writeFile(path.join(data, 'result.json'), JSON.stringify({ passed: true, simulation: true, checks }, null, 2));
console.log(checks.join('\n'));
console.log(`Evidence ${path.join(data, 'result.json')}`);
