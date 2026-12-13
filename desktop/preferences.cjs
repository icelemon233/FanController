const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const choices = {
  'cinna-fancon-theme': ['system', 'light', 'dark'],
  'cinna-fancon-close': ['tray', 'exit'],
  'cinna-fancon-navigation': ['expanded', 'collapsed'],
  'cinna-fancon-mode': ['均衡', '静音', '强冷'],
};

function decodeDomString(bytes) {
  if (!bytes.length) return '';
  return bytes[0] === 0
    ? bytes.subarray(1).toString('utf16le')
    : bytes.subarray(1).toString('latin1');
}

async function importLegacyPreferences(directory, electronDirectory) {
  const marker = path.join(electronDirectory, 'legacy-preferences.json');
  try {
    return JSON.parse(await fs.readFile(marker, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const preferences = {};
  const legacy = path.join(directory, 'webview-v2/EBWebView/Default/Local Storage/leveldb');
  let entries;
  try {
    entries = await fs.readdir(legacy, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (entries) {
    const temporary = path.join(electronDirectory, `legacy-storage-${randomUUID()}`);
    await fs.mkdir(temporary, { recursive: true });
    try {
      for (const entry of entries) {
        if (entry.isSymbolicLink()) throw new Error('旧显示偏好包含链接，已保留原目录。');
        if (entry.isFile() && /^(CURRENT|MANIFEST-\d+|\d+\.(?:ldb|log))$/.test(entry.name))
          await fs.copyFile(path.join(legacy, entry.name), path.join(temporary, entry.name));
      }
      const { ClassicLevel } = require('classic-level');
      const database = new ClassicLevel(temporary, {
        createIfMissing: false,
        keyEncoding: 'buffer',
        valueEncoding: 'buffer',
      });
      try {
        await database.open();
        const prefix = Buffer.from('_https://cinna-fancon.example\0');
        for await (const [key, value] of database.iterator()) {
          if (!key.subarray(0, prefix.length).equals(prefix)) continue;
          const name = decodeDomString(key.subarray(prefix.length));
          if (!Object.hasOwn(choices, name)) continue;
          const choice = decodeDomString(value);
          if (choices[name].includes(choice)) preferences[name] = choice;
        }
      } finally {
        await database.close();
      }
    } finally {
      await fs.rm(temporary, { recursive: true, force: true });
    }
  }
  for (const [file, key] of [
    ['theme.preference', 'cinna-fancon-theme'],
    ['close.preference', 'cinna-fancon-close'],
  ]) {
    try {
      const value = (await fs.readFile(path.join(directory, file), 'utf8')).trim();
      if (choices[key].includes(value)) preferences[key] = value;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await fs.mkdir(electronDirectory, { recursive: true });
  await fs.writeFile(marker, JSON.stringify(preferences));
  return preferences;
}

module.exports = { importLegacyPreferences, decodeDomString };
