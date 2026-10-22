#!/usr/bin/env node
// make-preview.mjs — derive the shareable PREVIEW copy of dist/ (what GitHub Pages serves).
//
// dist/ is the deliverable and carries the live page's own robots tag ("index, follow"), because it
// is meant to replace the live homepage. A preview on another host must not be indexed, so the copy
// swaps that one tag for noindex and adds robots.txt + .nojekyll. Nothing else changes: the script
// proves it by reversing the swap and comparing with dist/index.html byte for byte (fails closed).
// The canonical link stays on https://peoriaheights.cookies.co/ on purpose: the live page is the real one.
//
//   node src/tools/make-preview.mjs --out <dir>      (everything in <dir> except .git is replaced)

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = path.join(ROOT, 'dist');
const i = process.argv.indexOf('--out');
if (i < 0 || !process.argv[i + 1]) { console.error('usage: node src/tools/make-preview.mjs --out <dir>'); process.exit(2); }
const OUT = path.resolve(process.argv[i + 1]);
if (OUT === DIST || OUT.startsWith(DIST + path.sep)) { console.error('refusing to write inside dist/'); process.exit(2); }

const NOINDEX = '<meta name="robots" content="noindex, nofollow, noarchive, noimageindex">';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) if (f !== '.git') fs.rmSync(path.join(OUT, f), { recursive: true, force: true });
fs.cpSync(DIST, OUT, { recursive: true });

const src = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const tags = src.match(/<meta name="robots"[^>]*>/g) || [];
if (tags.length !== 1) { console.error('expected exactly one robots meta in dist/index.html, found ' + tags.length); process.exit(1); }
const out = src.replace(tags[0], NOINDEX);
if (out.replace(NOINDEX, tags[0]) !== src) { console.error('the preview differs from dist/ by more than the robots tag'); process.exit(1); }
fs.writeFileSync(path.join(OUT, 'index.html'), out);
fs.writeFileSync(path.join(OUT, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

const count = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(d, e.name)) : 1), 0);
console.log('preview written: ' + OUT);
console.log('  files       ' + count(OUT) + ' (dist ' + count(DIST) + ' + robots.txt + .nojekyll)');
console.log('  robots      ' + NOINDEX);
console.log('  index.html  sha256 ' + sha(out) + '  (dist ' + sha(src).slice(0, 16) + '…)');
