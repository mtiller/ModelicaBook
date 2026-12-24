// Enhance Expressive Code's highlighted DOM. Its copy button stores the
// complete original source separately in data-code.
(() => {
  const processed = new WeakSet();

  function findAnnotations(source) {
    // Treat comments as whitespace and strings and quoted identifiers as
    // opaque tokens. Include unterminated literals/comments through EOF.
    const tokens = /\s+|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|'(?:\\[\s\S]|[^'\\])*(?:'|\\?$)|[A-Za-z0-9_]+|./gs;
    const annotations = [];
    let start;
    const openings = [];

    for (const { 0: token, index } of source.matchAll(tokens)) {
      if (/^\s|^\/[/\*]/.test(token)) continue;
      if (token === '(') openings.push(start);
      if (token === ')') {
        const opening = openings.pop();
        if (opening !== undefined) annotations.push({ start: opening, end: index + 1 });
      }
      start = token === 'annotation' ? index + token.length : undefined;
    }

    // A nested annotation is invalid Modelica. Prefer the outer range when
    // a malformed example contains overlapping pairs.
    let lastEnd = 0;
    return annotations.sort((a, b) => a.start - b.start).filter(({ start, end }) => {
      if (start < lastEnd) return false;
      lastEnd = end;
      return true;
    });
  }

  function textPoint(code, offset) {
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (offset <= node.length) return [node, offset];
      offset -= node.length;
    }
    return [code, code.childNodes.length];
  }

  function wrapText(code, from, to, toEnd = false) {
    const range = document.createRange();
    range.setStart(...textPoint(code, from));
    if (toEnd) range.setEnd(code, code.childNodes.length);
    else range.setEnd(...textPoint(code, to));

    const wrapper = document.createElement('span');
    wrapper.append(range.extractContents());
    // Put the wrapper directly in .code, outside any split highlighting span.
    const marker = document.createElement('span');
    range.insertNode(marker);
    while (marker.parentNode !== code) {
      const parent = marker.parentNode;
      const tail = parent.cloneNode(false);
      while (marker.nextSibling) tail.append(marker.nextSibling);
      parent.after(marker, tail);
    }
    marker.replaceWith(wrapper);
    return wrapper;
  }

  function enhance(pre) {
    if (processed.has(pre)) return;
    processed.add(pre);

    const lines = [...pre.querySelectorAll('.ec-line > .code')];
    const texts = lines.map(line => line.textContent);
    let offset = 0;
    const starts = texts.map(text => {
      const start = offset;
      offset += text.length + 1;
      return start;
    });
    const annotations = findAnnotations(texts.join('\n'));
    const folds = [];

    // Work right to left so the original text offsets to the left of each
    // fold still locate the same highlighted text.
    for (const { start, end } of annotations.reverse()) {
      const first = starts.findLastIndex(offset => offset <= start);
      const last = starts.findLastIndex(offset => offset < end);
      const multiline = first !== last;
      const body = wrapText(lines[first], start - starts[first],
        multiline ? texts[first].length : end - starts[first], multiline);

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'anno-toggle';
      body.before(toggle);

      const continuation = lines.slice(first + 1, last + 1).map(code => code.parentElement);
      const anchor = document.createComment('annotation suffix');
      let suffix;
      if (multiline) {
        // Move the closing line's suffix beside the collapsed toggle. The
        // anchor lets us return it, including any later toggles on that line.
        suffix = wrapText(lines[last], end - starts[last], 0, true);
        suffix.before(anchor);
      }

      function setExpanded(expanded) {
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.setAttribute('aria-label', expanded ? 'Collapse annotation' : 'Expand annotation');
        toggle.textContent = expanded ? '−' : '(…)';
        body.hidden = !expanded;
        continuation.forEach(line => { line.hidden = !expanded; });
        if (suffix) {
          if (expanded) anchor.after(suffix);
          else body.after(suffix);
        }
      }

      toggle.addEventListener('click', () => setExpanded(body.hidden));
      folds.push({ body, setExpanded });
    }
    folds.forEach(({ setExpanded }) => setExpanded(false));

    if (!folds.length) return;
    let restore;
    window.addEventListener('beforeprint', () => {
      restore ??= folds.filter(({ body }) => body.hidden);
      restore.forEach(({ setExpanded }) => setExpanded(true));
    });
    window.addEventListener('afterprint', () => {
      restore?.forEach(({ setExpanded }) => setExpanded(false));
      restore = undefined;
    });
  }

  function run() {
    document.querySelectorAll('pre[data-language="modelica"]').forEach(enhance);
  }
  document.addEventListener('DOMContentLoaded', run);
  document.addEventListener('astro:page-load', run);
})();
