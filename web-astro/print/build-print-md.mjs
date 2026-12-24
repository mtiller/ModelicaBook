#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const docs = 'src/content/docs';
const routeId = route => route.replaceAll('/', '--');
let listings = 0;
let plots = 0;
let pages = 0;

// The RST converter currently passes simple tables through as prose.
function lowerTables(block) {
  const border = '=+(?: +={2,})+';
  const table = new RegExp(`^(${border}) *\\n([^\\n]+)\\n(?:${border}|-+(?: +-+)+) *\\n([\\s\\S]*?)^${border} *$`, 'gm');
  return block.replace(table, (_whole, rule, header, rows) => {
    const columns = rule.match(/=+/g).length;
    const cells = [header, ...rows.trimEnd().split('\n').filter(line => !/^-+(?: +-+)+ *$/.test(line))].map(line => line.trim().split(/ {2,}/));
    if (cells.some(row => row.length !== columns)) return _whole;
    cells.splice(1, 0, Array(columns).fill('---'));
    return cells.map(row => '| ' + row.map(cell => cell.replaceAll('|', '\\|')).join(' | ') + ' |').join('\n');
  });
}

function lower(file, route, level) {
  pages++;
  let text = fs.readFileSync(file, 'utf8');
  const header = text.match(/^---\n([\s\S]*?)\n---\n/);
  const title = header?.[1].match(/^title: (.+)$/m)?.[1];
  if (!title) throw new Error(`Missing title in ${file}`);
  text = text.slice(header[0].length);
  const imports = new Map();
  // Consume the generated MDX prelude before touching document blocks.
  for (;;) {
    text = text.trimStart();
    const declaration = text.match(/^(?:import .*|export const body = .*|export const lines = [\s\S]*?\n};)\n/);
    if (!declaration) break;
    const raw = declaration[0].match(/^import (\w+) from '([^']+)\?raw';/);
    if (raw) imports.set(raw[1], path.resolve(path.dirname(file), raw[2]));
    text = text.slice(declaration[0].length);
  }

  // Preserve fenced examples verbatim.
  const blocks = text.split(/(^```[^\n]*\n[\s\S]*?^```[ \t]*$)/m);
  const unnumbered = route.startsWith('front/') || route === 'genindex';
  const body = blocks.map((block, index) => {
    if (index % 2) return block;
    return lowerTables(block)
      .replace(/^<Code code=\{(body|lines)\((\w+)(?:, '([^']*)')?\)\}([^\n]*)\/>$/gm,
        (_tag, helper, variable, spec, attrs) => {
          const source = fs.readFileSync(imports.get(variable), 'utf8').split('\n');
          const selected = helper === 'body' ? source.slice(1) : spec.split(',').flatMap(part => {
            const range = part.trim().match(/^(\d+)(?:-(\d*))?$/);
            if (!range) throw new Error(`Unsupported line selection "${spec}" in ${file}`);
            const start = Number(range[1]);
            const end = range[2] === '' ? source.length : Number(range[2] ?? start);
            return source.slice(start - 1, end);
          });
          const caption = attrs.match(/title="([^"]*)"/)?.[1];
          listings++;
          return `${caption ? `**${caption}**\n\n` : ''}` + '```modelica\n' +
            selected.join('\n').trimEnd() + '\n```';
        })
      .replace(/^<SimFigure id="([^"]+)"([^\n]*)\/>$/gm, (_tag, id, attrs) => {
        plots++;
        const caption = attrs.match(/caption="([^"]*)"/)?.[1] || id;
        return `![${caption}](public/plots/${id}.svg){#${routeId(route)}--${id}}`;
      })
      .replace(/^(#+) (.*?)(?:\s+\{\/\* #([\w-]+) \*\/\})?$/gm,
        (_line, hashes, heading, id) => {
          const attrs = [id && `#${routeId(route)}--${id}`, unnumbered && '.unnumbered'].filter(Boolean);
          const label = route === 'genindex' && heading === '#' ? 'Symbols' : heading;
          return `${'#'.repeat(level + hashes.length - 1)} ${label}${attrs.length ? ` {${attrs.join(' ')}}` : ''}`;
        })
      .replace(/\]\(\/(figures|plots)\//g, '](public/$1/')
      .replace(/^:::(\w+)(?:\[(.*)\])?[ \t]*$/gm,
        (_line, kind, caption) => `:::: {.${kind}}\n${caption ? `**${caption}**\n` : ''}`)
      .replace(/^:::[ \t]*$/gm, '::::')
      .replace(/(!?)\[([^\]\n]*)\]\((#[\w-]+)\)/g, (_link, image, label, target) =>
        `${image}[${label}](#${routeId(route)}--${target.slice(1)})`);
  }).join('');
  return `${'#'.repeat(level)} ${title} {#${routeId(route)}${unnumbered ? ' .unnumbered' : ''}}\n\n${body.trim()}\n\n`;
}

function firstLeaf(item) {
  return item.slug ?? firstLeaf(item.items[0]);
}

const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('Usage: node print/build-print-md.mjs <book|chapter.mdx> <out.md>');

let book;
if (input === 'book') {
  const sidebar = JSON.parse(fs.readFileSync('tools/sidebar.gen.json', 'utf8'));
  // The sidebar parser also sees the commented Advanced and conditional TODO toctrees.
  book = sidebar.flatMap(group => group.items).filter(item => !['advanced', 'todo'].includes(item.slug)).map(item => {
    if (item.slug) return lower(`${docs}/${item.slug}.mdx`, item.slug, 1);
    const route = path.posix.dirname(firstLeaf(item));
    return lower(`${docs}/${route}.mdx`, route, 1) +
      item.items.map(child => lower(`${docs}/${child.slug}.mdx`, child.slug, 2)).join('');
  }).join('');
} else {
  book = lower(input, path.basename(input, '.mdx'), 1);
}

fs.writeFileSync(output, book);
console.error(`Lowered ${pages} pages, ${listings} source listings and ${plots} simulation figures`);
