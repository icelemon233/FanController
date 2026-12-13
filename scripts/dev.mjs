import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const watchRoot = root.replaceAll('\\', '/');
const generatedWatchPaths = [
  '.runtime/**',
  '.packaging/**',
  '.deps/**',
  'native/**/bin/**',
  'native/**/obj/**',
  'native/**/publish/**',
].map((relative) => `${watchRoot}/${relative}`);
await import('./ensure-electron.mjs');
const native = path.join(root, 'native/publish/FanController.Bridge.exe');
try {
  await fs.access(native);
} catch {
  execFileSync('pwsh', ['-NoProfile', '-File', path.join(root, 'scripts/create-icon.ps1')], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });
  execFileSync('pwsh', ['-NoProfile', '-File', path.join(root, 'scripts/build-native.ps1')], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });
}
try {
  await fs.access(path.join(root, 'desktop/win32/window-frame.node'));
} catch {
  execFileSync(process.execPath, [path.join(root, 'scripts/build-window-frame.mjs')], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
  });
}
const electronExecutable = require('electron');
const server = await createServer({
  root,
  mode: 'desktop',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: { ignored: generatedWatchPaths },
  },
});
let address;
try {
  await server.listen();
  address = server.httpServer?.address();
  if (!address || typeof address === 'string')
    throw new Error('The renderer server did not bind a local port.');
} catch (error) {
  await server.close();
  throw error;
}
const electronEnvironment = { ...process.env };
delete electronEnvironment.ELECTRON_RUN_AS_NODE;
electronEnvironment.CINNA_DEV_SERVER_URL = `http://127.0.0.1:${address.port}/`;
let electron;
try {
  electron = spawn(electronExecutable, ['.', ...process.argv.slice(2)], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: false,
    env: electronEnvironment,
  });
} catch (error) {
  await server.close();
  throw error;
}
electron.once('error', async (error) => {
  console.error(error);
  await server.close();
  process.exitCode = 1;
});
electron.once('exit', async (code) => {
  await server.close();
  process.exitCode = code ?? 1;
});
