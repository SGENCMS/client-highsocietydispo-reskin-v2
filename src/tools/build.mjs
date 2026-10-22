#!/usr/bin/env node
// build.mjs — assemble src/ into dist/. No dependencies.
//
//   node src/tools/build.mjs [--out dist] [--only 03-specials] [--swap 01-hero=labs/hero-options/option-b]
//   --swap builds a section from another folder's section.mjs (+ section.css) instead of src/: a design option
//   is a whole real page with one slide replaced (labs/, never dist/)
//
// Copy comes only from src/content/home.json (extracted from the reskin page by build-content.py, proved by
// prove-content.py). Each section is a module in src/sections/ exporting
//   export const meta = { id, order, label }
//   export function render(content, h, ctx) -> html string
// and may ship src/styles/sections/<file>.css and src/scripts/sections/<file>.js.
// Shared behaviour is src/scripts/site.js.
//
// The build never wipes dist/ while a checker may be reading it: it writes to a temp directory and swaps.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { makeHelpers } from '../lib/h.mjs';
import { minify as minifyJs, tokenize as jsTokens } from './jsmin.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const OUT = path.resolve(ROOT, arg('out', 'dist'));
const ONLY = arg('only', '');
const SWAP = Object.fromEntries((arg('swap', '') || '').split(',').filter(Boolean).map((x) => { const [k, v] = x.split('='); return [k, path.resolve(ROOT, v)]; }));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(read(p));

const content = json('src/content/home.json');
const images = json('src/content/images.json');
const origin = content.meta.origin;
const h = makeHelpers({ content, images, origin });

// ---- sections ---------------------------------------------------------------
const secDir = path.join(ROOT, 'src', 'sections');
// --only builds the chrome and one slide, and never imports another builder's half-written module
// --include 01-hero,05-picks builds the chrome and just those sections as a full page (the lead's integration builds
// while builders are mid-way); --only keeps its solo-section meaning for the checker
const INCLUDE = (arg('include', '') || '').split(',').filter(Boolean);
const files = fs.readdirSync(secDir).filter((f) => /^\d\d-.*\.mjs$/.test(f)).filter((f) => !ONLY || f.startsWith('00-') || f.replace(/\.mjs$/, '') === ONLY).filter((f) => !INCLUDE.length || f.startsWith('00-') || INCLUDE.includes(f.replace(/\.mjs$/, ''))).sort();
const sections = [];
for (const f of files) {
  const swapped = SWAP[f.replace(/\.mjs$/, '')];
  const mod = await import(pathToFileURL(swapped ? path.join(swapped, 'section.mjs') : path.join(secDir, f)).href + '?v=' + Date.now());
  if (typeof mod.render !== 'function') throw new Error(f + ' does not export render()');
  sections.push({ file: f, name: f.replace(/\.mjs$/, ''), meta: mod.meta || {}, render: mod.render });
}

const ctx = { images, origin, sections: sections.map((s) => ({ name: s.name, ...s.meta })) };
const chrome = sections.find((s) => s.name.startsWith('00-'));
const slides = sections.filter((s) => !s.name.startsWith('00-') && (!ONLY || s.name === ONLY));
if (!chrome) throw new Error('src/sections/00-chrome.mjs is required');
const chromeParts = chrome.render(content, h, ctx);       // { head, header, mainStart, after }
const rendered = slides.map((s) => ({ name: s.name, html: s.render(content, h, ctx) }));
// A slide whose root is <footer> is the page footer (contentinfo): it sits after </main>.
const isFooter = (r) => /^\s*<footer\b/.test(r.html);
const body = rendered.filter((r) => !isFooter(r)).map((r) => `\n<!-- ${r.name} -->\n` + r.html).join('\n');
const footerHtml = rendered.filter(isFooter).map((r) => `\n<!-- ${r.name} -->\n` + r.html).join('\n');

// ---- styles -----------------------------------------------------------------
const styleOrder = ['tokens.css', 'fonts.css', 'theme.css', 'base.css', 'components.css'];
let css = styleOrder.map((f) => `/* ==== ${f} ==== */\n` + read('src/styles/' + f)).join('\n\n');
for (const s of sections) {
  const p = SWAP[s.name] ? path.join(SWAP[s.name], 'section.css') : path.join(ROOT, 'src', 'styles', 'sections', s.name + '.css');
  if (fs.existsSync(p)) css += `\n\n/* ==== sections/${s.name}.css ==== */\n` + fs.readFileSync(p, 'utf8');
}
// A `*/` inside comment prose silently ends the comment and kills the rules after it.
const opens = (css.match(/\/\*/g) || []).length; const closes = (css.match(/\*\//g) || []).length;
if (opens !== closes) throw new Error(`CSS comment delimiters unbalanced: ${opens} "/*" vs ${closes} "*/"`);

// ---- ship lean CSS --------------------------------------------------------
// 1. custom properties nothing reads are dropped (tokens.css keeps every value the live site was measured with)
// 2. comments and runs of whitespace go; strings and url() are copied untouched
const referenced = (txt) => new Set([...txt.matchAll(/var\(\s*(--[\w-]+)/g), ...txt.matchAll(/setProperty\(\s*'(--[\w-]+)'/g)].map((m) => m[1]));
// kept even when no rule reads them: --slide-mode is read by src/tools/check.mjs (getPropertyValue); the
// weight tokens and the brand colours are the deliverable's documented token set
const KEEP = /^--(slide-mode|red|black|white|dark-red|cream|charcoal|headlight|neon|oxblood|night|chrome|clay|bar-h|dock-h|fab-h|pad-x|pad-y|s-[1-6]|radius|font-(display|head|body)|fs-[a-z0-9]+)$/;
function pruneVars(src, extra) {
  for (let pass = 0; pass < 6; pass++) {
    const used = referenced(src + '\n' + extra);
    const next = src.replace(/(^|[;{\s])(--[\w-]+)\s*:[^;{}]*;/g, (m, pre, name) => (used.has(name) || KEEP.test(name) ? m : pre));
    if (next === src) return src;
    src = next;
  }
  return src;
}
function minifyCss(src) {
  let out = '', i = 0, q = null;
  while (i < src.length) {
    const ch = src[i];
    if (q) { out += ch; if (ch === '\\') { out += src[i + 1] || ''; i += 2; continue; } if (ch === q) q = null; i++; continue; }
    if (ch === '"' || ch === "'") { q = ch; out += ch; i++; continue; }
    if (ch === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
    if (/\s/.test(ch)) { while (i < src.length && /\s/.test(src[i])) i++; if (!out.endsWith(' ')) out += ' '; continue; }
    out += ch; i++;
  }
  return out.replace(/ ?([{};]) ?/g, '$1').replace(/;}/g, '}').trim();
}
const cssSourceBytes = css.length;

let js = read('src/scripts/site.js');
const scriptDir = path.join(ROOT, 'src', 'scripts', 'sections');
if (fs.existsSync(scriptDir)) for (const f of fs.readdirSync(scriptDir).filter((x) => x.endsWith('.js') && (!ONLY || x.startsWith(ONLY.slice(0, 3))) && (!INCLUDE.length || INCLUDE.some((n) => x.startsWith(n.slice(0, 3))))).sort()) js += `\n\n/* ==== sections/${f} ==== */\n` + fs.readFileSync(path.join(scriptDir, f), 'utf8');

css = minifyCss(pruneVars(css, js + '\n' + body + '\n' + footerHtml + '\n' + JSON.stringify(chromeParts)));

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10);
// the script ships minified (comments and whitespace only, nothing renamed): fail closed if the minified script's
// tokens differ from the source's or it does not compile
{
  const min = minifyJs(js), sig = (s) => jsTokens(s).map((t) => t.t + ':' + t.v).join('\u0001');
  if (sig(min) !== sig(js)) throw new Error('jsmin: the minified site.js does not carry the same tokens as the source');
  new vm.Script(min, { filename: 'site.js' });
  js = min;
}
const cssName = 'site.css', jsName = 'site.js';

// ---- document ---------------------------------------------------------------
// the first screen's largest picture is preloaded with the srcset and sizes its <img> uses: the image a section marks
// data-lcp (the hero's storefront background, measured as the largest paint on a phone, 2026-10-20), else the first
// promo banner
const lcpImg = /<img([^>]*\sdata-lcp\b[^>]*)>/.exec(body);
const lcpAttr = (k) => { const x = lcpImg && new RegExp('\\s' + k + '="([^"]*)"').exec(lcpImg[1]); return x ? x[1] : ''; };
// an art-directed LCP (<picture>: a <source media> plus an <img> carrying data-lcp-media, the media its own file
// serves) gets one preload per media, so each screen fetches only the file it paints
const lcpSource = lcpImg && lcpAttr('data-lcp-media') ? (() => { const at = body.indexOf(lcpImg[0]); const pic = body.lastIndexOf('<picture>', at); const src = pic >= 0 ? /<source([^>]*)>/.exec(body.slice(pic, at)) : null; return src ? src[1] : null; })() : null;
const srcAttr = (k) => { const x = lcpSource && new RegExp('\\s' + k + '="([^"]*)"').exec(lcpSource); return x ? x[1] : ''; };
// the phone file's AVIF twin (a typed <source> just before the <img>): the phone preload fetches it, typed, so a browser
// without AVIF skips the preload instead of fetching a file it cannot paint
const lcpAvif = lcpSource ? (() => { const at = body.indexOf(lcpImg[0]); const pic = body.lastIndexOf('<picture>', at); const m2 = /<source([^>]*\stype="image\/avif"[^>]*)>/.exec(body.slice(pic, at)); return m2 ? m2[1] : null; })() : null;
const avifAttr = (k) => { const x = lcpAvif && new RegExp('\\s' + k + '="([^"]*)"').exec(lcpAvif); return x ? x[1] : ''; };
const lcpPreload = !lcpImg ? '' : lcpSource
  ? `<link rel="preload" as="image" media="${srcAttr('media')}" imagesrcset="${srcAttr('srcset')}" imagesizes="${srcAttr('sizes')}" fetchpriority="high">` + (lcpAvif
    ? `<link rel="preload" as="image" type="image/avif" media="${lcpAttr('data-lcp-media')}" imagesrcset="${avifAttr('srcset')}" imagesizes="${avifAttr('sizes')}" fetchpriority="high">`
    : `<link rel="preload" as="image" media="${lcpAttr('data-lcp-media')}" href="${lcpAttr('src')}"${lcpAttr('srcset') ? ` imagesrcset="${lcpAttr('srcset')}" imagesizes="${lcpAttr('sizes')}"` : ''} fetchpriority="high">`)
  : `<link rel="preload" as="image" href="${lcpAttr('src')}"${lcpAttr('srcset') ? ` imagesrcset="${lcpAttr('srcset')}" imagesizes="${lcpAttr('sizes')}"` : ''} fetchpriority="high">`;
const m = content.meta;
const html = `<!doctype html>
<html lang="${h.esc(m.lang)}" class="no-js">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${h.esc(m.title)}</title>
<meta name="description" content="${h.esc(m.description)}">
<meta name="theme-color" content="${h.esc(m.themeColor)}">
<link rel="canonical" href="${h.esc(m.canonical)}">
${m.head.map((t) => `<meta ${t.attr}="${h.esc(t.key)}" content="${h.esc(t.content)}">`).join('\n')}
<link rel="icon" type="image/svg+xml" href="assets/b-mark-badge-keyline.svg">
<script>document.documentElement.className=document.documentElement.className.replace('no-js','js');requestAnimationFrame(function(){var e=document.documentElement;if(e.className.indexOf('reveal-on')<0)e.className+=' hero-shown'})</script>
<link rel="preload" href="assets/changa-one-400.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="assets/work-sans-400.woff2" as="font" type="font/woff2" crossorigin>
${lcpPreload}
<link rel="stylesheet" href="styles/${cssName}?v=${hash(css)}">
${chromeParts.head || ''}
</head>
<body>
${chromeParts.header}
<main id="main-inner" class="slides">
${chromeParts.mainStart || ''}
${body}
</main>
${footerHtml}
${chromeParts.after || ''}
<script src="scripts/${jsName}?v=${hash(js)}" defer onerror="document.documentElement.className=document.documentElement.className.replace(/\\bjs\\b/,'no-js')"></script>
</body>
</html>
`;

// ---- write (temp dir, then swap) ---------------------------------------------
const tmp = OUT + '.tmp-' + process.pid;
fs.rmSync(tmp, { recursive: true, force: true });
for (const d of ['styles', 'scripts', 'assets']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
fs.writeFileSync(path.join(tmp, 'index.html'), html);
fs.writeFileSync(path.join(tmp, 'styles', cssName), css);
fs.writeFileSync(path.join(tmp, 'scripts', jsName), js);
const used = new Set([...html.matchAll(/assets\/([A-Za-z0-9._-]+)/g)].map((x) => x[1]).concat([...css.matchAll(/assets\/([A-Za-z0-9._-]+)/g)].map((x) => x[1])));
let bytes = 0;
for (const f of used) {
  const src = path.join(ROOT, 'assets', 'optimized', f);
  if (!fs.existsSync(src)) throw new Error('referenced asset is missing from assets/optimized: ' + f);
  fs.copyFileSync(src, path.join(tmp, 'assets', f)); bytes += fs.statSync(src).size;
}
// the SEO files the skill's sr-seo stage emitted (robots.txt, sitemap.xml, llms.txt) ship with every build
const STATIC = path.join(ROOT, 'src', 'static');
if (fs.existsSync(STATIC)) for (const f of fs.readdirSync(STATIC)) fs.copyFileSync(path.join(STATIC, f), path.join(tmp, f));
const old = OUT + '.old-' + process.pid;
if (fs.existsSync(OUT)) fs.renameSync(OUT, old);
fs.renameSync(tmp, OUT);
fs.rmSync(old, { recursive: true, force: true });

console.log(`built ${path.relative(ROOT, OUT)}/index.html  sections: ${slides.map((s) => s.name).join(', ') || '(none)'}`);
console.log(`  html ${(html.length / 1024).toFixed(1)} KB · css ${(css.length / 1024).toFixed(1)} KB (from ${(cssSourceBytes / 1024).toFixed(0)} KB of source) · js ${(js.length / 1024).toFixed(1)} KB · ${used.size} assets ${(bytes / 1024).toFixed(0)} KB`);
