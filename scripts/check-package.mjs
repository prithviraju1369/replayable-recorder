#!/usr/bin/env node
// Looks through what `npm run build` wrote to dist/ for code the Chrome Web Store refuses:
// the signs of a script written into a hidden frame,
// and code fetched from elsewhere.
//   node scripts/check-package.mjs            fails (exit 1) and names the file and the sign
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { FORBIDDEN } = createRequire(import.meta.url)('./axeForStore.cjs');
const dist = path.join(root, 'dist');
const SIGNS = [
  ...FORBIDDEN.map(re => [re, 'a script written into a hidden frame']),
  [/<script[^>]+src=["']https?:/i, 'a script loaded from another site'],
  [/importScripts\(\s*["']https?:/, 'a script loaded from another site'],
];
// Our own files hold no code made from text; the accessibility library keeps its own (never run in Chrome).
const OWN = [[/\beval\(/, 'eval'], [/new Function\(/, 'new Function'], [/document\.write\(/, 'document.write']];
const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
if (!fs.existsSync(dist)) { console.error('No dist/: run npm run build first.'); process.exit(1); }
walk(dist);
const found = [];
for (const f of files.filter(f => /\.(js|html|json)$/.test(f))) {
  const rel = path.relative(dist, f); const text = fs.readFileSync(f, 'utf8');
  for (const [re, why] of SIGNS) if (re.test(text)) found.push(`${rel}: ${why} (${re})`);
  if (!rel.startsWith('vendor/')) for (const [re, why] of OWN) if (re.test(text)) found.push(`${rel}: ${why}`);
}
if (fs.existsSync(path.join(dist, 'vendor/axe.min.js'))) found.push('vendor/axe.min.js: the minified library is in the package; it ships as vendor/axe.js');
if (found.length) { console.error('The package is not fit for the store:\n  ' + found.join('\n  ')); process.exit(1); }
console.log(`Package check: ${files.length} files, nothing the store refuses was found.`);
