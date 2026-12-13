const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { ClassicLevel } = require('classic-level');
const { importLegacyPreferences } = require('../../desktop/preferences.cjs');

async function hashes(directory) {
  const files = await fs.readdir(directory);
  return Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        file,
        createHash('sha256')
          .update(await fs.readFile(path.join(directory, file)))
          .digest('hex'),
      ]),
    ),
  );
}

test('imports known WebView2 preferences from a private copy and preserves the source database', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'FanController-preferences-'));
  try {
    const legacy = path.join(root, 'webview-v2/EBWebView/Default/Local Storage/leveldb');
    const database = new ClassicLevel(legacy, { keyEncoding: 'buffer', valueEncoding: 'buffer' });
    const prefix = Buffer.from('_https://cinna-fancon.example\0');
    const key = (name) => Buffer.concat([prefix, Buffer.from([1]), Buffer.from(name)]);
    await database.put(
      key('cinna-fancon-theme'),
      Buffer.concat([Buffer.from([1]), Buffer.from('dark')]),
    );
    await database.put(
      key('cinna-fancon-navigation'),
      Buffer.concat([Buffer.from([1]), Buffer.from('collapsed')]),
    );
    await database.put(
      key('cinna-fancon-mode'),
      Buffer.concat([Buffer.from([0]), Buffer.from('静音', 'utf16le')]),
    );
    await database.put(
      key('other-private-value'),
      Buffer.concat([Buffer.from([1]), Buffer.from('synthetic-private-value')]),
    );
    await database.close();
    const before = await hashes(legacy);
    await fs.writeFile(path.join(root, 'close.preference'), 'exit');
    const result = await importLegacyPreferences(root, path.join(root, 'electron'));
    assert.deepEqual(result, {
      'cinna-fancon-theme': 'dark',
      'cinna-fancon-navigation': 'collapsed',
      'cinna-fancon-mode': '静音',
      'cinna-fancon-close': 'exit',
    });
    assert.deepEqual(await hashes(legacy), before);
    assert.deepEqual(await importLegacyPreferences(root, path.join(root, 'electron')), result);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
