import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('dist');
async function walk(dir) {
  return (await Promise.all((await readdir(dir, { withFileTypes: true })).map(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]))).flat();
}
const files = await walk(root);
const pages = files.filter(f => f.endsWith('.html'));
if (pages.length < 500) throw new Error(`Only ${pages.length} HTML pages found`);
const contents = new Map(await Promise.all(pages.map(async f => [f, await readFile(f, 'utf8')])));
const missing = new Set(), anchors = new Set();
for (const [file, html] of contents) {
  for (const match of html.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)) {
    const raw = match[1].replaceAll('&amp;', '&');
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(raw)) continue;
    let url;
    try { url = new URL(raw, 'https://book.invalid/' + path.relative(root, file)); } catch { continue; }
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { missing.add(raw); continue; }
    let target = path.join(root, pathname);
    try { if ((await stat(target)).isDirectory()) target = path.join(target, 'index.html'); await stat(target); }
    catch { missing.add(`${path.relative(root, file)}: ${raw}`); continue; }
    if (url.hash && contents.has(target)) {
      let id; try { id = decodeURIComponent(url.hash.slice(1)); } catch { id = url.hash.slice(1); }
      const ids = [...contents.get(target).matchAll(/\b(?:id|name)\s*=\s*["']([^"']*)["']/gi)].map(m => m[1]);
      if (!ids.includes(id)) anchors.add(`${path.relative(root, target)}#${id}`);
    }
  }
}
console.log(`Checked ${pages.length} pages; ${missing.size} missing targets; ${anchors.size} missing anchors`);
for (const item of missing) console.error(`Missing target: ${item}`);
for (const item of anchors) console.warn(`Missing anchor: ${item}`);
if (missing.size || (anchors.size && process.argv.includes('--strict-anchors'))) process.exitCode = 1;
