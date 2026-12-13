const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

test('the actual Vite development document permits its React preamble under CSP', async () => {
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: path.resolve(__dirname, '../../vite.config.ts'),
    mode: 'desktop',
    server: { host: '127.0.0.1', port: 0, strictPort: true, open: false },
  });
  try {
    await server.listen();
    const address = server.httpServer.address();
    const html = await (await fetch(`http://127.0.0.1:${address.port}/`)).text();
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1];
    assert.ok(policy);
    const inline = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)).filter(
      (script) => script[2].trim() && !/\bsrc=/.test(script[1]),
    );
    assert.ok(inline.length > 0);
    for (const script of inline) {
      const nonce = /nonce="([^"]+)"/.exec(script[1])?.[1];
      assert.ok(nonce);
      assert.ok(policy.includes(`'nonce-${nonce}'`));
    }
    assert.ok(policy.includes('ws://127.0.0.1:*'));
  } finally {
    await server.close();
  }
});
