import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const directory = path.dirname(require.resolve('electron/package.json'));
const { version } = require('electron/package.json');
let installed = false;
try {
  installed = (await fs.readFile(path.join(directory, 'dist/version'), 'utf8')).trim().replace(/^v/, '') === version;
  await fs.access(path.join(directory, 'dist/electron.exe'));
  await fs.access(path.join(directory, 'path.txt'));
} catch {
  installed = false;
}
if (!installed) execFileSync(process.execPath, [path.join(directory, 'install.js')], { windowsHide: true, stdio: 'inherit' });
await fs.access(require('electron'));
