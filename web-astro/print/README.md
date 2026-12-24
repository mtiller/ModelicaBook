# Whole-book print spike (MIC-85)

The English book builds from generated MDX with Pandoc 3.15 and Typst 0.14.2.
Use the generated sidebar for reading order. The print build includes chapter
overview pages and skips the commented Advanced Topics and conditional TODO
pages that currently leak into the sidebar.

From `web-astro`, with the official Pandoc and Typst binaries on PATH:

```sh
npm install --no-package-lock
npm run print
pandoc --defaults print/pandoc-defaults.yaml -V papersize=a4 \
  -o dist/print/ModelicaByExample-a4.pdf dist/print/book.md
java -jar /path/to/epubcheck.jar dist/print/ModelicaByExample.epub
```

The command generates `dist/print/book.md`, the Letter PDF and EPUB 3.
`PAPER=a4 npm run print` selects A4 instead of Letter for the default PDF filename.
The Lua filter resolves links and audits missing resources. It prints unresolved
references and preserves their display text in the output. Pandoc-crossref is
unnecessary for this implementation.

To reproduce the Chinese font check with Noto Serif CJK SC available to Typst:

```sh
npm run convert
mkdir -p dist/print
node print/build-print-md.mjs src/content/docs/cn/front/preface.mdx dist/print/preface-zh.md
pandoc --defaults print/pandoc-defaults.yaml -M lang=zh -V lang=zh \
  -V mainfont='Noto Serif CJK SC' -o dist/print/preface-zh.pdf dist/print/preface-zh.md
```

## Replacement gaps

- Restore page-title and figure labels upstream, and reconcile misspelled
  targets. The build reports 69 unresolved link occurrences, including index
  links. Generated simulation captions fall back to case IDs.
- Compare source fidelity. The converter drops raw and print-only material,
  including the legacy page-numbering instructions and the HTML iframe in
  Pendulums. The dedication photo survives via the alternate image branch.
  The print pass expands comma-separated source ranges but does not carry
  over listing line emphasis.
- Review print layout. The generated title and contents share the first page,
  page numbers run continuously in Arabic, and the index uses linked
  occurrence numbers instead of PDF page numbers. The default Typst layout
  also leaves substantial whitespace around some figures and long listings.
  The EPUB has a text title page.
