import { mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';

const root = process.cwd();
const source = resolve(root, 'src');
const target = resolve(root, 'tgcloud/lib');
mkdirSync(target, { recursive: true });

const excluded = new Set(['index.js']);
const files = readdirSync(source).filter((name) => name.endsWith('.js') && !excluded.has(name));
for (const name of files) copyFileSync(join(source, name), join(target, basename(name)));
console.log(`Synced ${files.length} source modules into tgcloud/lib.`);
console.log('Cloudflare Worker entry src/index.js is intentionally not copied.');
