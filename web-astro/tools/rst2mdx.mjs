#!/usr/bin/env node
// MIC-84 — RST → MDX converter (prose-preserving, route-aware).
//
// Emits prose VERBATIM (so existing gettext catalogs match on migration) while
// mapping the book's directive/role surface. Route-aware: computes .mo import
// depth from the output route and resolves :ref: cross-references against a
// global label map (same-page → #anchor; other page → /route/#anchor).
//
// CLI:   node tools/rst2mdx.mjs <in.rst> <out.mdx> [--route a/b/c] [--desc "..."]
// Module: import { convertRst } from './rst2mdx.mjs'

import fs from 'node:fs';

// `.. figure:: /path/Name.*` is a Sphinx glob: the file exists under one of
// several extensions and the builder chooses. Resolve against text/source with
// the HTML builder's preference (vector first), and pass a literal path through
// untouched.
const ASSET_EXTS = ['svg', 'png', 'jpg', 'jpeg', 'gif'];
const ASSET_ROOT = '../text';
function resolveAsset(rel) {
  // Collapse any ../ a page-relative reference brought with it, so the copy
  // step gets a path under text/ rather than one that escapes it.
  const norm = (p) => {
    const out = [];
    for (const part of p.split('/')) {
      if (part === '.' || part === '') continue;
      if (part === '..') out.pop(); else out.push(part);
    }
    return out.join('/');
  };
  const tryPath = (candidate) => {
    const n = norm(candidate);
    return fs.existsSync(`${ASSET_ROOT}/${n}`) ? n : null;
  };
  if (!rel.endsWith('.*')) return tryPath(rel);
  const stem = rel.slice(0, -1);   // drop the '*', keep the '.'
  for (const ext of ASSET_EXTS) {
    const hit = tryPath(`${stem}${ext}`);
    if (hit) return hit;
  }
  return null;
}

const UNDER = /^(?:([-=^~])\1+|(["'`#*+.:])\2{2,})\s*$/; // two dashes suffice under a two-letter title ("If")
const indentOf = (l) => l.match(/^(\s*)/)[1].length;
const slugRoute = (p) => p.replace(/\.rst$/, '').replace(/_/g, '-'); // RST path → route
export const varName = (p) => p.split('/').pop().replace(/\.mo$/, '').replace(/[^A-Za-z0-9]/g, '_').replace(/^(\d)/, '_$1');

// Scan a single RST for its explicit labels and page title.
export function scanLabels(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const labels = [];
  let pageTitle = null, pending = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\.\.\s+_([\w-]+):\s*$/);
    if (m) { pending.push(m[1]); continue; }
    if (lines[i].trim() && i + 1 < lines.length && UNDER.test(lines[i + 1]) && !lines[i].startsWith('..')) {
      const title = lines[i].trim();
      if (pageTitle === null) pageTitle = title;
      for (const l of pending) labels.push({ label: l, anchor: l, title });
      pending = [];
    } else if (pending.length && lines[i].trim()) {
      const topic = lines[i].match(/^\.\. topic::\s*(.+)$/);
      for (const l of pending) labels.push({ label: l, anchor: l, title: topic?.[1] || null });
      pending = [];
    }
  }
  for (const l of pending) labels.push({ label: l, anchor: l, title: null });
  return { pageTitle, labels };
}

export function scanBookLabels(files, routeOf) {
  const labels = new Map();
  const titleByRoute = new Map();
  for (const file of files) {
    const route = routeOf(file);
    const { pageTitle, labels: pageLabels } = scanLabels(fs.readFileSync(file, 'utf8'));
    if (pageTitle) titleByRoute.set(route, pageTitle);
    for (const { label, anchor, title } of pageLabels) {
      const key = label.toLowerCase();
      if (!labels.has(key)) labels.set(key, { route, anchor, title: title || pageTitle });
    }
  }
  return { labels, titleByRoute };
}

// Known block directives — anything else with a single colon and no body is
// treated as a stray comment/typo'd label (e.g. the malformed `.. cooling-if-expr:`).
const KNOWN = new Set(['index', 'toctree', 'todo', 'todolist', 'ifconfig', 'raw', 'only', 'math',
  'literalinclude', 'code-block', 'sourcecode', 'code', 'topic', 'note', 'warning', 'tip',
  'plot', 'figure', 'image']);

export function convertRst(text, { route = '', desc = '', labels = new Map() } = {}) {
  // Expand tabs → spaces so indentation math is consistent (some RST blocks,
  // e.g. raw-html iframes, mix tabs and spaces which otherwise breaks dedent).
  const lines = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/\t/g, '        '));
  const depth = 4 + (route ? route.split('/').length - 1 : 0); // docs/<route>.mdx → repo root
  const up = '../'.repeat(depth);

  const ref = (label, textOverride) => {
    const hit = labels.get(label.toLowerCase());
    if (!hit) return textOverride ? `[${textOverride}](#${label})` : `[](#${label})`;
    const samePage = hit.route === route;
    const target = samePage ? `#${hit.anchor}` : `/${hit.route}/#${hit.anchor}`;
    const disp = textOverride || hit.title || '';
    return `[${disp}](${target})`;
  };
  const inline = (s) => {
    if (!s) return s;
    let o = s;
    o = o.replace(/:ref:`([^<`]+?)\s*<([^>]+?)>`/g, (_m, t, l) => ref(l.trim(), t.trim()));
    o = o.replace(/:ref:`([^`<]+?)`/g, (_m, l) => ref(l.trim(), null));
    o = o.replace(/:math:`([^`]+?)`/g, (_m, x) => `$${x}$`);
    o = o.replace(/`([^`<]+?)\s*<([^>]+?)>`_/g, (_m, t, u) => `[${t.trim()}](${u.trim()})`);
    o = o.replace(/\[([^\]]*)\]_/g, '');            // footnote refs (aligned with migrate-gettext)
    o = o.replace(/``([^`]+?)``/g, (_m, x) => `\`${x}\``);
    o = o.replace(/\\ /g, '');
    return o;
  };

  const imports = new Map();
  const usedVars = new Set();
  let usesSimFigure = false;
  const uniqueVar = (p) => { let v = varName(p); let n = 2; while (usedVars.has(v)) v = `${varName(p)}_${n++}`; usedVars.add(v); return v; };
  const out = [];
  const indexEntries = [];   // { term, route, anchor }  (MIC-136)
  const assets = [];         // { src (repo path), dest (basename) }  (MIC-134)
  const inlinePlots = [];    // { id, source } for `.. plot::` with an inline script
  let title = null;
  let currentAnchor = null;  // nearest section anchor, for index links
  const levelChars = [];
  let pendingLabels = [];
  const warnings = [];
  const headingLevel = (ch) => { let i = levelChars.indexOf(ch); if (i < 0) { levelChars.push(ch); i = levelChars.length - 1; } return i; };

  function collectIndented(src, i, base) {
    const body = []; let j = i;
    while (j < src.length && src[j].trim() === '') j++;
    const start = j; let ind = null;
    for (; j < src.length; j++) {
      const l = src[j];
      if (l.trim() === '') { body.push(''); continue; }
      if (indentOf(l) <= base) break;
      if (ind === null) ind = indentOf(l);
      body.push(l.slice(ind));
    }
    while (body.length && body[body.length - 1] === '') body.pop();
    return { body, next: start === j ? i : j };
  }

  // Collect index terms from a `.. index::` arg + body (single:/pair:/see: prefixes stripped).
  function addIndex(arg, body) {
    const raw = [arg, ...body].filter(Boolean);
    for (let entry of raw) {
      entry = entry.replace(/^(single|pair|triple|see|seealso|module|keyword)\s*:\s*/i, '');
      for (const term of entry.split(/[;,]/).map((t) => t.replace(/^\s*!\s*/, '').trim()).filter(Boolean)) {
        indexEntries.push({ term, route, anchor: currentAnchor });
      }
    }
  }

  // Process a slice of RST lines, appending output blocks to `sink`.
  function emit(src, sink) {
    let para = [];
    const flush = () => { if (!para.length) return; const t = para.join('\n').trim(); if (t) sink.push(inline(t)); para = []; };
    const emitAnchors = () => {
      if (!pendingLabels.length) return;
      currentAnchor = pendingLabels[0];
      for (const id of pendingLabels) sink.push(`<span id="${id}"></span>`);
      pendingLabels = [];
    };

    for (let i = 0; i < src.length; i++) {
      const line = src[i];

      let m = line.match(/^\.\.\s+_([\w-]+):\s*$/);
      if (m) { flush(); pendingLabels.push(m[1]); continue; }

      if (line.trim() && i + 1 < src.length && UNDER.test(src[i + 1]) && !line.startsWith('..')) {
        flush();
        const lvl = headingLevel(src[i + 1].trim()[0]);
        if (lvl === 0 && title === null) {
          title = line.trim();
          emitAnchors();
        } else {
          const anchor = pendingLabels.shift();
          emitAnchors();
          if (anchor) currentAnchor = anchor;
          const anchorTag = anchor ? ` {/* #${anchor} */}` : '';
          sink.push(`${'#'.repeat(Math.max(2, lvl + 1))} ${inline(line.trim())}${anchorTag}`);
        }
        i++; continue;
      }

      m = line.match(/^\.\.\s+([a-z][a-z0-9_-]*)::?(.*)$/);
      if (m) {
        flush();
        emitAnchors();
        const name = m[1], arg = m[2].trim(), base = indentOf(line);
        const singleColon = /^\.\.\s+[a-z][a-z0-9_-]*:(?!:)/.test(line);

        if (name === 'index') { const c = collectIndented(src, i + 1, base); i = c.next - 1; addIndex(arg, c.body); continue; }
        if (['toctree', 'todo', 'todolist'].includes(name)) { const c = collectIndented(src, i + 1, base); i = c.next - 1; continue; }
        if (name === 'ifconfig' || name === 'raw') { const c = collectIndented(src, i + 1, base); i = c.next - 1; continue; }
        if (name === 'only') {
          const c = collectIndented(src, i + 1, base); i = c.next - 1;
          if (/^html\b/.test(arg) || /^not\s+latex/.test(arg)) emit(c.body, sink); // recurse — keep nested directives
          continue;
        }
        if (name === 'math') {
          let expr; if (arg) expr = arg; else { const c = collectIndented(src, i + 1, base); expr = c.body.join('\n').trim(); i = c.next - 1; }
          const aligned = /(^|[^\\])&|\\\\/.test(expr) ? `\\begin{aligned}\n${expr}\n\\end{aligned}` : expr;
          sink.push(`$$\n${aligned}\n$$`); continue;
        }
        if (name === 'literalinclude') {
          const c = collectIndented(src, i + 1, base); i = c.next - 1;
          const opts = {}; for (const b of c.body) { const om = b.match(/^:([\w-]+):\s*(.*)$/); if (om) opts[om[1]] = om[2].trim(); }
          if (!imports.has(arg)) imports.set(arg, uniqueVar(arg));
          const spec = opts.lines || '1-'; const fname = arg.split('/').pop();
          const mark = opts['emphasize-lines'] ? ` mark={[${opts['emphasize-lines'].split(',').map((x) => `'${x.trim()}'`).join(',')}]}` : '';
          sink.push(`<Code code={lines(${imports.get(arg)}, '${spec}')} lang="modelica" title="${fname}"${mark} />`); continue;
        }
        if (['code-block', 'sourcecode', 'code'].includes(name)) {
          const c = collectIndented(src, i + 1, base); i = c.next - 1;
          const lang = /modelica|mos/.test(arg) || !arg ? 'modelica' : 'text';
          sink.push('```' + lang + '\n' + c.body.join('\n').replace(/\s+$/, '') + '\n```'); continue;
        }
        if (['topic', 'note', 'warning', 'tip'].includes(name)) {
          const c = collectIndented(src, i + 1, base); i = c.next - 1;
          const kind = name === 'topic' ? 'note' : name;
          const inner = []; emit(c.body, inner);              // recurse into admonition body
          sink.push(`:::${kind}[${inline(arg)}]\n${inner.join('\n\n')}\n:::`); continue;
        }
        if (name === 'plot') {
          const c = collectIndented(src, i + 1, base); i = c.next - 1;
          const opts = {}; for (const b of c.body) { const om = b.match(/^:([\w-]+):\s*(.*)$/); if (om) opts[om[1]] = om[2].trim(); }
          // `.. plot::` with no argument carries a matplotlib script in its body
          // rather than naming one of the book's cases. There is no case to
          // simulate and no /plots/<id>.svg to show, so it became
          // <SimFigure id=""> fetching /plots/.svg. Write the script out under a
          // route-derived id for render-plots.py to draw, and point at that.
          if (!arg) {
            const body = c.body.filter((b) => !b.match(/^:[\w-]+:/)).join('\n').replace(/\s+$/, '');
            if (!body.trim()) continue;
            const iid = 'inline-' + route.replace(/\//g, '-') + '-' + (inlinePlots.length + 1);
            inlinePlots.push({ id: iid, source: body });
            sink.push(`![](/plots/${iid}.svg)`); continue;
          }
          const pid = arg.split('/').pop().replace(/\.py$/, '');
          const interactive = /\binteractive\b/.test(opts.class || '') ? ' interactive' : '';
          usesSimFigure = true;
          sink.push(`<SimFigure id="${pid}"${interactive} />`); continue;
        }
        if (name === 'figure' || name === 'image') {
          const c = collectIndented(src, i + 1, base); i = c.next - 1;
          const options = new Map();
          let pos = 0;
          while (pos < c.body.length) {
            const option = c.body[pos].match(/^:([\w-]+):\s*(.*)$/);
            if (!option) break;
            const parts = [option[2]];
            while (/^\s+\S/.test(c.body[++pos] || '')) parts.push(c.body[pos].trim());
            options.set(option[1], parts.join(' ').trim());
          }
          const caption = name === 'figure'
            ? c.body.slice(pos).join('\n').trim().split(/\n\s*\n/, 1)[0].replace(/\s+/g, ' ')
            : '';
          const cap = inline(caption).replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
            .replace(/(`+|\*\*?)(\S(?:.*?\S)?)\1/g, '$2');
          const alt = (options.get('alt') ?? cap).replace(/[\\\[\]`*]/g, '\\$&');
          // Sphinx lets `.. figure:: path/Name.*` stand for whichever extension
          // exists, and picks per builder. Emitting the `.*` verbatim is what
          // left 76 distinct images 404ing across the book. Resolve it here,
          // preferring the vector form the way the HTML builder does.
          const dir = route.includes('/') ? route.slice(0, route.lastIndexOf('/')) : '';
          const rel = arg.startsWith('/')
            ? 'source' + arg
            : `source/${dir ? dir + '/' : ''}${arg}`;
          const resolved = resolveAsset(rel);
          if (!resolved) { warnings.push(`missing image: ${arg}`); continue; }
          const bn = resolved.split('/').pop();
          assets.push({ src: resolved, dest: bn });  // repo: text/source/...
          sink.push(`![${alt}](/figures/${bn})`); continue;
        }
        // Unknown directive: a stray single-colon marker with no body is a typo'd
        // label/comment (e.g. `.. cooling-if-expr:`) — drop it quietly. Otherwise warn.
        const c = collectIndented(src, i + 1, base); i = c.next - 1;
        if (!(singleColon && c.body.length === 0)) warnings.push(`unhandled directive '${name}': ${arg}`);
        continue;
      }

      if (/^\.\.\s/.test(line) && !line.match(/^\.\.\s+_/)) continue; // RST comment
      if (line.trim() === '') { flush(); continue; }
      emitAnchors();
      para.push(line);
    }
    flush();
    emitAnchors();
  }

  emit(lines, out);

  const fmLines = ['---', `title: ${(title || route).replace(/"/g, "'")}`];
  if (desc) fmLines.push(`description: ${desc}`);
  fmLines.push('---', '');
  const importLines = [`import { Code } from '@astrojs/starlight/components';`];
  if (usesSimFigure) importLines.push(`import SimFigure from '${up}web-astro/src/components/SimFigure.astro';`);
  for (const [p, v] of imports) importLines.push(`import ${v} from '${up}${p.replace(/^\//, '')}?raw';`);
  const helper = `\nexport const lines = (s, spec) => {\n  const L = s.split('\\n');\n  const m = spec.match(/^(\\d+)-(\\d*)$/);\n  const a = m ? +m[1] : 1, b = m && m[2] ? +m[2] : L.length;\n  return L.slice(a - 1, b).join('\\n').replace(/\\s+$/, '');\n};\n`;
  const mdx = `${fmLines.join('\n')}\n${importLines.join('\n')}\n${helper}\n${out.join('\n\n')}\n`;
  return { mdx, title, imports: imports.size, blocks: out.length, warnings, indexEntries, assets, inlinePlots };
}

// ---- CLI ----
if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , inFile, outFile] = process.argv;
  const rIdx = process.argv.indexOf('--route'); const dIdx = process.argv.indexOf('--desc');
  if (!inFile || !outFile) { console.error('usage: rst2mdx.mjs <in.rst> <out.mdx> [--route a/b] [--desc "..."]'); process.exit(1); }
  const r = convertRst(fs.readFileSync(inFile, 'utf-8'), { route: rIdx >= 0 ? process.argv[rIdx + 1] : slugRoute(inFile.split('/source/').pop() || ''), desc: dIdx >= 0 ? process.argv[dIdx + 1] : '' });
  fs.writeFileSync(outFile, r.mdx);
  console.error(`wrote ${outFile}\n  imports:${r.imports} blocks:${r.blocks} warnings:${r.warnings.length} index:${r.indexEntries.length}`);
  for (const w of r.warnings) console.error('   ⚠ ' + w);
}
