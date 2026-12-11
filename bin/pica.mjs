#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const realSelf = fs.realpathSync(fileURLToPath(import.meta.url));
const rootDir = path.resolve(path.dirname(realSelf), '..');
const distCli = path.join(rootDir, 'dist', 'cli.mjs');

if (fs.existsSync(distCli)) {
  await import(pathToFileURL(distCli).href);
} else {
  const tsxBin = path.join(rootDir, 'node_modules', '.bin', 'tsx');
  const srcCli = path.join(rootDir, 'server', 'cli.ts');
  const cmd = fs.existsSync(tsxBin) ? tsxBin : 'npx';
  const args = fs.existsSync(tsxBin)
    ? [srcCli, ...process.argv.slice(2)]
    : ['tsx', srcCli, ...process.argv.slice(2)];
  const res = spawnSync(cmd, args, { stdio: 'inherit' });
  process.exit(res.status ?? 1);
}
