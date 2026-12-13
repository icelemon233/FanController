const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createInterface } = require('node:readline');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const runFile = promisify(execFile);

function decodeMessage(line) {
  const value = JSON.parse(line);
  if (
    !value ||
    typeof value !== 'object' ||
    !['bridge-ready', 'bridge-blocked', 'reply', 'snapshot', 'service-error', 'notice'].includes(
      value.Type,
    )
  )
    throw new Error('Unexpected message.');
  if (value.Type === 'snapshot') {
    const frame = value.Snapshot;
    if (
      (value.RecoveryPending !== undefined && typeof value.RecoveryPending !== 'boolean') ||
      typeof frame?.Time !== 'string' ||
      ![frame.Channels, frame.Sensors, value.Profiles, value.Recommendations].every(
        (list) => Array.isArray(list) && list.every((item) => typeof item?.Id === 'string'),
      ) ||
      frame.Channels.some(
        (channel) => typeof channel.Status !== 'string' || typeof channel.Owned !== 'boolean',
      ) ||
      value.Recommendations.some((item) => typeof item.Eligible !== 'boolean')
    )
      throw new Error('Incomplete telemetry.');
  }
  if (
    value.Type === 'reply' &&
    (typeof value.Id !== 'string' || typeof value.Success !== 'boolean')
  )
    throw new Error('Invalid reply.');
  return value;
}

class NativeClient extends EventEmitter {
  constructor(directory, dataDirectory, demo = false) {
    super();
    this.pending = new Map();
    this.directory = directory;
    this.dataDirectory = dataDirectory;
    this.demo = demo;
    this.ownsInstance = false;
    this.connected = false;
    this.latest = null;
    this.stopping = false;
    this.child = spawn(
      path.join(directory, 'FanController.Bridge.exe'),
      ['--data-dir', dataDirectory, ...(demo ? ['--demo'] : [])],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    const readyTimer = setTimeout(() => this.fail(new Error('风扇桥接启动超时。')), 15000);
    this.ready.then(
      () => clearTimeout(readyTimer),
      () => clearTimeout(readyTimer),
    );
    let diagnostic = '';
    this.child.stderr.on('data', (chunk) => {
      diagnostic = (diagnostic + chunk).slice(-4000);
    });
    this.lines = createInterface({ input: this.child.stdout });
    this.lines.on('line', (line) => {
      if (this.offlineError) return;
      let message;
      try {
        message = decodeMessage(line);
      } catch {
        this.fail(new Error('风扇桥接返回了无效消息。'));
        return;
      }
      if (message.Type === 'bridge-ready') {
        this.ownsInstance = true;
        this.resolveReady();
      } else if (message.Type === 'bridge-blocked') {
        const error = new Error(message.Message);
        error.code = message.Mode === 'restoration' ? 'WORKER_RECOVERING' : 'ALREADY_RUNNING';
        this.fail(error);
      } else if (message.Type === 'reply') {
        const request = this.pending.get(message.Id);
        if (!request) return;
        clearTimeout(request.timer);
        this.pending.delete(message.Id);
        request.resolve(message);
      } else {
        if (message.Type === 'snapshot') {
          this.latest = message;
          this.connected = true;
        }
        if (message.Type === 'service-error') {
          this.connected = false;
          this.latest = null;
          const error = new Error(message.Message || '风扇服务已断开。');
          for (const request of this.pending.values()) {
            clearTimeout(request.timer);
            request.reject(error);
          }
          this.pending.clear();
        }
        this.emit('message', message);
      }
    });
    this.child.stdin.on('error', (error) => this.fail(error));
    this.child.on('error', (error) => this.fail(error));
    this.child.on('exit', (code) => {
      if (this.stopping && code === 0) return;
      this.fail(new Error(diagnostic || `风扇桥接已退出（${code}）。请重新打开应用。`));
    });
  }

  fail(error) {
    if (this.offlineError) return;
    this.offlineError = error;
    this.connected = false;
    this.latest = null;
    // EOF makes the bridge restore its worker before the next instance takes over.
    if (!this.child.stdin.destroyed && !this.child.stdin.writableEnded) this.child.stdin.end();
    this.rejectReady(error);
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
    this.emit('offline', error);
  }

  get healthy() {
    const value = this.latest?.Snapshot?.Time;
    const match = typeof value === 'string' && /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(value);
    const time = match ? Number(match[1]) : Date.parse(value);
    const age = Date.now() - time;
    return this.connected && Number.isFinite(age) && age >= -1000 && age <= 6000;
  }

  async request(command) {
    await this.ready;
    if (this.offlineError) throw this.offlineError;
    if (this.pending.has(command.Id)) throw new Error('风扇请求标识重复。');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(command.Id);
          reject(new Error('风扇操作响应超时，请核对当前风扇状态后重试。'));
        },
        ['ready', 'enableMotherboard', 'reconnect'].includes(command.Action) ? 180000 : 30000,
      );
      this.pending.set(command.Id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify(command)}\n`, (error) => {
        if (error) this.fail(error);
      });
    });
  }

  async close() {
    if (this.child.exitCode === 0) return;
    if (this.child.exitCode !== null || this.child.signalCode !== null) {
      if (this.ownsInstance) await this.assertStopped();
      return;
    }
    this.stopping = true;
    try {
      const result = await this.request({
        Type: 'command',
        Id: `exit-${randomUUID()}`,
        Action: 'shutdown',
      });
      if (!result.Success) throw new Error(result.Message);
    } catch (error) {
      this.stopping = false;
      throw error;
    }
    this.connected = false;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('风扇桥接尚未退出，请稍后重试。')), 15000);
      const finish = (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`风扇桥接退出异常（${code}）。`));
      };
      this.child.once('exit', finish);
      if (this.child.exitCode !== null) {
        this.child.off('exit', finish);
        finish(this.child.exitCode);
      }
    });
    this.lines.close();
  }

  async assertStopped() {
    try {
      await runFile(
        path.join(this.directory, 'FanController.Bridge.exe'),
        ['--check-running', '--data-dir', this.dataDirectory, ...(this.demo ? ['--demo'] : [])],
        { windowsHide: true, timeout: 5000 },
      );
    } catch (error) {
      if (error.code === 10)
        throw new Error('风扇服务仍在恢复原设置，请等待完成后重试连接或退出。');
      throw error;
    }
  }
}

module.exports = { NativeClient, decodeMessage };
