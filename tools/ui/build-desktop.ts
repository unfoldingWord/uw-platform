import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopFiles } from './desktop-web.ts';

const dist = fileURLToPath(new URL('../../apps/uw-desktop/dist', import.meta.url));

rmSync(dist, { recursive: true, force: true });
for (const [path, contents] of await desktopFiles()) {
  const file = join(dist, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}
console.log('Wrote the desktop front end to apps/uw-desktop/dist.');
