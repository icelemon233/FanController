import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { productInputs } from './cinna-build-inputs.mjs';
import { verifyWindowFrame } from './build-window-frame.mjs';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const product = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const output = path.resolve(
  process.argv[2] || path.join(root, '.packaging', `electron-${product.version}-${randomUUID()}`),
);
if (!output.toLowerCase().startsWith(root.toLowerCase() + path.sep))
  throw new Error('Application output must stay in the project.');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const frontend = await productInputs(root, 'frontend');
const build = JSON.parse(await fs.readFile(path.join(root, 'dist/build-info.json'), 'utf8'));
if (
  build.version !== product.version ||
  build.target !== 'native' ||
  build.inputs.digest !== frontend.digest
)
  throw new Error('Build the current desktop frontend before packaging.');
const native = JSON.parse(
  (await fs.readFile(path.join(root, 'native/publish/build-inputs.json'), 'utf8')).replace(
    /^\uFEFF/,
    '',
  ),
);
if ((await productInputs(root, 'native')).digest !== native.inputs.digest)
  throw new Error('Build the current hardware bridge before packaging.');
for (const [relative, hash] of Object.entries(native.outputs)) {
  if (digest(await fs.readFile(path.join(root, relative))) !== hash)
    throw new Error(`Native output changed after compilation ${relative}`);
}
await verifyWindowFrame();
const builder = require.resolve('electron-builder/out/cli/cli.js');
await new Promise((resolve, reject) => {
  const child = spawn(
    process.execPath,
    [
      builder,
      '--dir',
      '--win',
      '--x64',
      '--publish',
      'never',
      `--config.directories.output=${output}`,
    ],
    { cwd: root, windowsHide: true, stdio: 'inherit' },
  );
  child.once('error', reject);
  child.once('exit', (code) =>
    code === 0 ? resolve() : reject(new Error(`Electron packaging failed ${code}`)),
  );
});
if (
  (await productInputs(root, 'frontend')).digest !== frontend.digest ||
  (await productInputs(root, 'native')).digest !== native.inputs.digest
)
  throw new Error('Application sources changed during packaging.');
const payload = path.join(output, 'win-unpacked');
await fs.access(path.join(payload, 'FanController.exe'));
await fs.access(path.join(payload, 'native/FanController.Bridge.exe'));
await fs.access(path.join(payload, 'native/FanController - 主板风扇控制.exe'));
const record = {
  version: product.version,
  payload,
  frontend: frontend.digest,
  native: native.inputs.digest,
  builtAt: new Date().toISOString(),
};
await fs.writeFile(
  path.join(root, '.packaging/latest-application.json'),
  `${JSON.stringify(record, null, 2)}\n`,
);
console.log(payload);
