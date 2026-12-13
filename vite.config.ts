import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { type InputManifest, productInputs } from './scripts/cinna-build-inputs.mjs';
import version from './version.json' with { type: 'json' };
export default defineConfig(({ command, mode }) => {
  const browserDemo = mode === 'demo' || (command === 'serve' && mode !== 'desktop');
  const projectRoot = fileURLToPath(new URL('./', import.meta.url));
  let buildInputs: InputManifest;
  return {
    html: command === 'serve' ? { cspNonce: 'fan-controller-development' } : undefined,
    // Generated installers and test profiles often contain their own HTML and libraries.
    // They are neither renderer entry points nor hot-reload inputs.
    optimizeDeps: { entries: ['index.html'] },
    server: {
      watch: {
        ignored: [
          '**/.packaging/**',
          '**/.runtime/**',
          '**/.deps/**',
          '**/.installer-build/**',
          '**/work/**',
          '**/artifacts/**',
          '**/installers/**',
        ],
      },
    },
    plugins: [
      react(),
      {
        name: 'fancon-development-csp',
        transformIndexHtml(html) {
          return command === 'serve'
            ? html
                .replace(
                  "script-src 'self'",
                  "script-src 'self' 'nonce-fan-controller-development'",
                )
                .replace("connect-src 'self'", "connect-src 'self' ws://127.0.0.1:*")
            : html;
        },
      },
      {
        name: 'fancon-build-contract',
        apply: 'build',
        async buildStart() {
          buildInputs = await productInputs(projectRoot, 'frontend');
        },
        async generateBundle(_options, bundle) {
          if ((await productInputs(projectRoot, 'frontend')).digest !== buildInputs.digest)
            throw new Error('Frontend sources changed while building.');
          const sourceIcon = readFileSync(
            new URL('./docs/brand/cinna-app-icon.png', import.meta.url),
          );
          const webIcon = readFileSync(new URL('./src/assets/app-icon.png', import.meta.url));
          if (!sourceIcon.equals(webIcon)) {
            throw new Error(
              'Regenerate app icons from the Cinna source with scripts/create-icon.ps1 before building.',
            );
          }
          if (
            !browserDemo &&
            Object.values(bundle).some(
              (item) =>
                item.type === 'chunk' &&
                Object.keys(item.modules).some((id) => /\/demo(?:Gateway|Data)\.ts$/.test(id)),
            )
          ) {
            throw new Error('Desktop production builds must not include the browser demo adapter.');
          }
          this.emitFile({
            type: 'asset',
            fileName: 'build-info.json',
            source: JSON.stringify({
              version: version.version,
              target: browserDemo ? 'demo' : 'native',
              iconSha256: createHash('sha256').update(webIcon).digest('hex'),
              inputs: buildInputs,
            }),
          });
        },
      },
    ],
    define: { __FANCON_BROWSER_DEMO__: JSON.stringify(browserDemo) },
    base: './',
    build: { target: 'es2022', outDir: 'dist', sourcemap: false },
  };
});
