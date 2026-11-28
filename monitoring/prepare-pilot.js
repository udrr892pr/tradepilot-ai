import { cp, mkdir, readdir } from 'node:fs/promises';

const files = {
  'index.html': './pilot/index.html',
  'pilot.js': './pilot/pilot.js',
  'manifest.webmanifest': './pilot/manifest.webmanifest',
  'styles.css': '../styles.css',
  'push-worker.js': '../push-worker.js'
};
const assets = new URL('./.pilot-assets/', import.meta.url);
await mkdir(assets, { recursive: true });
for (const entry of await readdir(assets, { withFileTypes: true })) {
  if (!Object.hasOwn(files, entry.name) || !entry.isFile()) throw new Error('Unexpected entry in pilot assets: ' + entry.name);
}
await Promise.all(Object.entries(files).map(([name, path]) =>
  cp(new URL(path, import.meta.url), new URL(name, assets))));
