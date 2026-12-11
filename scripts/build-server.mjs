import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

fs.mkdirSync(distDir, { recursive: true });

await build({
  entryPoints: [path.join(rootDir, 'server/cli.ts')],
  outfile: path.join(distDir, 'cli.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'esm',
  banner: {
    js: '#!/usr/bin/env node',
  },
  logLevel: 'info',
});

await build({
  entryPoints: [path.join(rootDir, 'server/gateway.ts')],
  outfile: path.join(distDir, 'server.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'esm',
  logLevel: 'info',
});

fs.chmodSync(path.join(distDir, 'cli.mjs'), 0o755);
console.log('✓ Bundled dist/cli.mjs and dist/server.mjs for pure Node.js runtime.');
