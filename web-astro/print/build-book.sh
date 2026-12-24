#!/usr/bin/env sh
set -eu
mkdir -p dist/print
node print/build-print-md.mjs book dist/print/book.md
pandoc --defaults print/pandoc-defaults.yaml -V papersize="${PAPER:-us-letter}" \
  -o dist/print/ModelicaByExample.pdf dist/print/book.md
pandoc --defaults print/pandoc-defaults.yaml -t epub3 \
  -o dist/print/ModelicaByExample.epub dist/print/book.md
