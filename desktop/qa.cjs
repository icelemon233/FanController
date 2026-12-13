const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

async function waitFor(predicate, message) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(message);
}

async function checkRecovery(window, client) {
  const contents = window.webContents;
  const channels = client.latest.Snapshot.Channels;
  const profiles = channels.map((channel, index) => ({
    Id: channel.Id,
    Name: channel.Name,
    RpmId: channel.DefaultRpmId,
    Role: channel.Group === 'GPU' ? 'GPU' : index === 0 ? 'CPU' : 'Case',
    Source: channel.Group === 'GPU' ? 'group/gpu' : 'group/cpu',
    Mode: channel.Group === 'GPU' ? 2 : index === 0 ? 1 : 0,
    Excluded: index === 1,
    Manual: 57,
    Minimum: 34,
    RiseSeconds: 2,
    FallSeconds: 15,
    Points: [
      { Temperature: 30, Duty: 35 },
      { Temperature: 85, Duty: 100 },
    ],
  }));
  const saved = await client.request({
    Type: 'command',
    Id: 'qa-save',
    Action: 'plan',
    Profiles: profiles,
  });
  assert.equal(saved.Success, true, saved.Message);
  const release = await client.request({ Type: 'command', Id: 'qa-release', Action: 'release' });
  assert.equal(release.Success, true, release.Message);
  const click = async (selector) => {
    const find = `document.querySelector(${JSON.stringify(selector)})`;
    await waitFor(
      () => contents.executeJavaScript(`!!${find} && !${find}.disabled`),
      `Missing control ${selector}`,
    );
    await contents.executeJavaScript(`${find}.click()`);
  };
  await click('[data-testid="resume-saved"]');
  const owned = () => client.latest.Snapshot.Channels.filter((channel) => channel.Owned);
  await waitFor(() => owned().length === 2, 'Saved fans did not resume');
  const activeProfiles = () => owned().map((channel) => channel.ActiveProfile);
  assert.deepEqual(
    activeProfiles(),
    profiles.filter((profile) => profile.Mode !== 0),
  );
  await click('[data-testid="nav-settings"]');
  await click('#resume-on-startup');
  assert.equal(
    await contents.executeJavaScript("localStorage.getItem('cinna-fancon-startup-plan')"),
    'manual',
  );
  await click('#resume-on-startup');
  assert.equal(
    await contents.executeJavaScript("localStorage.getItem('cinna-fancon-startup-plan')"),
    'resume',
  );
  let loaded = false;
  contents.once('did-finish-load', () => {
    loaded = true;
  });
  contents.forcefullyCrashRenderer();
  await waitFor(() => loaded, 'Renderer was not automatically reloaded');
  await waitFor(
    () =>
      contents.executeJavaScript(
        "!!document.querySelector('[data-testid=release-all]:not(:disabled)')",
      ),
    'Overview did not reattach to the running worker',
  );
  assert.deepEqual(
    activeProfiles(),
    profiles.filter((profile) => profile.Mode !== 0),
  );
  assert.equal(client.healthy, true);
  const capture = await contents.capturePage();
  const bitmap = capture.toBitmap();
  const colors = new Set();
  for (let offset = 0; offset + 3 < bitmap.length; offset += 4 * 37)
    colors.add(bitmap.readUInt32LE(offset));
  assert.ok(colors.size > 16, 'Recovered window paints only its background');
}

async function run({ window, client, report, image, requestExit, dataDirectory, version }) {
  const checks = [];
  const deadline = Date.now() + 45000;
  while (!client.latest && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(client.latest?.Snapshot?.Demo, true, 'QA must use the simulated hardware worker');
  assert.ok(client.latest.Snapshot.Channels.length >= 4, 'simulated channels are available');
  checks.push('PASS: Electron connects to the authenticated simulated hardware worker');
  const renderer = await window.webContents.executeJavaScript(`({
    version: document.documentElement.dataset.appVersion,
    port: typeof window.fanController?.postMessage,
    node: typeof window.require,
    ready: !!document.querySelector('.app-layout'),
    title: document.title,
    errors: Array.from(document.querySelectorAll('.ant-alert-error')).map(x => x.textContent)
  })`);
  assert.equal(renderer.version, version);
  assert.equal(renderer.port, 'function');
  assert.equal(renderer.node, 'undefined');
  assert.equal(renderer.ready, true);
  checks.push('PASS: the production renderer loads through the isolated Electron preload');
  await checkRecovery(window, client);
  checks.push(
    'PASS: the overview reapplies the saved GPU curve and manual fan, preserving exclusions',
  );
  checks.push(
    'PASS: a simulated renderer crash recovers a painted overview with the same active fan profiles',
  );
  await window.webContents.executeJavaScript(
    "window.__qaExitGuard = e => e.preventDefault(); window.addEventListener('fancontroller-before-exit', window.__qaExitGuard)",
  );
  assert.equal(await requestExit(), false);
  assert.equal(window.isDestroyed(), false);
  assert.equal(client.connected, true);
  checks.push('PASS: renderer draft refusal keeps the window and simulated worker running');
  await window.webContents.executeJavaScript(
    "window.removeEventListener('fancontroller-before-exit', window.__qaExitGuard); delete window.__qaExitGuard",
  );
  await fs.mkdir(path.dirname(path.resolve(report)), { recursive: true });
  if (image) {
    const capture = await window.webContents.capturePage();
    await fs.writeFile(path.resolve(image), capture.toPNG());
  }
  await client.close();
  checks.push('PASS: exit waits for simulated fan restoration and the broker to stop');
  await fs.writeFile(
    path.join(dataDirectory, 'smoke-result.json'),
    JSON.stringify({ version, passed: true, renderer, checks }, null, 2),
  );
  await fs.writeFile(path.resolve(report), `${checks.join('\n')}\n`);
  const closed = await requestExit();
  if (!closed) throw new Error('The simulated application did not complete its safe exit.');
}

module.exports = { run };
