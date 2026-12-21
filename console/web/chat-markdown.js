// TASK-CCC-001: a small, safe Markdown subset for Console chat messages. The parser turns
// transcript text into a plain block/inline tree; the renderer builds only allow-listed elements
// and text nodes through dom.js. No HTML passthrough, no links, no images: anything else stays
// visible as inert text. Code gets a Kopieren control that copies exactly the displayed code.
import { el } from './dom.js';
import { message as msg } from './messages.js';

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const BULLET = /^ {0,3}[-*+][ \t]+(.*)$/;
const ORDERED = /^ {0,3}(\d{1,9})[.)][ \t]+(.*)$/;
const HEADING_OPEN = /^ {0,3}(#{1,6})[ \t]+([\s\S]*)$/;
const isBlank = (c) => c === ' ' || c === '\t';
/** TASK-AIJ-002: an ATX heading, matched in linear time; drops trailing blanks and a closing # run. */
const HEADING = { match(line) {
  const open = HEADING_OPEN.exec(line);
  if (!open) return null;
  const rest = open[2];
  // '.' never matched these, so such a line stays no heading, as before.
  if (/[\r\n\u2028\u2029]/.test(rest)) return null;
  let end = rest.length;
  while (end > 0 && isBlank(rest[end - 1])) end -= 1;
  let hashes = end;
  while (hashes > 0 && rest[hashes - 1] === '#') hashes -= 1;
  if (hashes < end && hashes > 0 && isBlank(rest[hashes - 1])) {
    end = hashes;
    while (end > 0 && isBlank(rest[end - 1])) end -= 1;
  }
  return [open[0], open[1], rest.slice(0, end)];
} };
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const TABLE_SEPARATOR = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/;

/** TASK-CPX-005: a table keeps at most this many columns and body rows; the rest stays paragraph text. */
export const MAX_TABLE_COLUMNS = 12;
export const MAX_TABLE_ROWS = 100;

/** Split a pipe-table row into cell texts at unescaped pipes; surplus cells join the last one. */
export function tableCells(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells = [];
  let cell = '';
  for (let i = 0; i < row.length; i += 1) {
    if (row[i] === '\\' && row[i + 1] === '|') { cell += '|'; i += 1; continue; }
    if (row[i] === '|') { cells.push(cell.trim()); cell = ''; continue; }
    cell += row[i];
  }
  cells.push(cell.trim());
  if (cells.length > MAX_TABLE_COLUMNS) cells.splice(MAX_TABLE_COLUMNS - 1, Infinity, cells.slice(MAX_TABLE_COLUMNS - 1).join(' | '));
  return cells;
}

/** A pipe row followed by a separator row with as many cells starts a table. */
const isTableStart = (line, next) => line.includes('|') && next !== undefined && TABLE_SEPARATOR.test(next)
  && tableCells(line).length === tableCells(next).length;

/**
 * Parse text into blocks: paragraph (lines), code (text), list (ordered, start, items),
 * heading (level, text), rule, quote (lines) and table (head, rows).
 */
export function parseChatMarkdown(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const blocks = [];
  let paragraph = null;
  let list = null;
  const endParagraph = () => { paragraph = null; };
  const endList = () => { list = null; };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (blocks.at(-1)?.type === 'quote' && !QUOTE.test(line)) blocks.at(-1).open = false;
    const fence = FENCE.exec(line);
    if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
      endParagraph(); endList();
      const marker = fence[1];
      const body = [];
      let j = i + 1;
      for (; j < lines.length; j += 1) {
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[j]);
        if (close && close[1][0] === marker[0] && close[1].length >= marker.length) break;
        body.push(lines[j]);
      }
      blocks.push({ type: 'code', text: body.join('\n') });
      i = j;
      continue;
    }
    if (!line.trim()) { endParagraph(); endList(); continue; }
    const heading = HEADING.match(line);
    if (heading) { endParagraph(); endList(); blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] }); continue; }
    if (RULE.test(line)) { endParagraph(); endList(); blocks.push({ type: 'rule' }); continue; }
    const quote = QUOTE.exec(line);
    if (quote) {
      endParagraph(); endList();
      const last = blocks.at(-1);
      if (last?.type === 'quote' && last.open) last.lines.push(quote[1]);
      else blocks.push({ type: 'quote', open: true, lines: [quote[1]] });
      continue;
    }
    if (isTableStart(line, lines[i + 1])) {
      endParagraph(); endList();
      const table = { type: 'table', head: tableCells(line), rows: [] };
      let j = i + 2;
      for (; j < lines.length && table.rows.length < MAX_TABLE_ROWS && lines[j].includes('|') && lines[j].trim(); j += 1) {
        const cells = tableCells(lines[j]);
        if (cells.length > table.head.length) cells.splice(table.head.length - 1, Infinity, cells.slice(table.head.length - 1).join(' | '));
        table.rows.push(cells);
      }
      blocks.push(table);
      i = j - 1;
      continue;
    }
    // TASK-HS6-010: inside a list, an indented fence is code in the item and an indented marker
    // opens one nested list level; deeper markers join that same nested list.
    const indent = /^[ \t]*/.exec(line)[0].length;
    if (list && indent >= 2) {
      const item = list.items.at(-1);
      const inner = FENCE.exec(line.slice(indent));
      if (inner && !(inner[1][0] === '`' && inner[2].includes('`'))) {
        const body = [];
        let j = i + 1;
        for (; j < lines.length; j += 1) {
          const close = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(lines[j]);
          if (close && close[1][0] === inner[1][0] && close[1].length >= inner[1].length) break;
          const lead = /^[ \t]*/.exec(lines[j])[0].length;
          body.push(lines[j].slice(Math.min(lead, indent)));
        }
        item.push({ type: 'code', text: body.join('\n') });
        i = j;
        continue;
      }
      const sub = BULLET.exec(line.slice(indent)) ?? ORDERED.exec(line.slice(indent));
      if (sub) {
        const subOrdered = !BULLET.test(line.slice(indent));
        let nested = item.at(-1);
        if (nested?.type !== 'list' || nested.ordered !== subOrdered) {
          nested = { type: 'list', ordered: subOrdered, start: subOrdered ? Number(sub[1]) : 1, items: [] };
          item.push(nested);
        }
        nested.items.push([sub[subOrdered ? 2 : 1]]);
        continue;
      }
      const nested = item.at(-1);
      if (nested?.type === 'list') { nested.items.at(-1).push(line.trim()); continue; }
    }
    const bullet = BULLET.exec(line);
    const ordered = bullet ? null : ORDERED.exec(line);
    if (bullet || ordered) {
      endParagraph();
      const isOrdered = Boolean(ordered);
      if (!list || list.ordered !== isOrdered) {
        list = { type: 'list', ordered: isOrdered, start: isOrdered ? Number(ordered[1]) : 1, items: [] };
        blocks.push(list);
      }
      list.items.push([(bullet ?? ordered)[bullet ? 1 : 2]]);
      continue;
    }
    if (list && /^[ \t]+\S/.test(line)) { list.items.at(-1).push(line.trim()); continue; }
    endList();
    if (!paragraph) { paragraph = { type: 'paragraph', lines: [] }; blocks.push(paragraph); }
    paragraph.lines.push(line);
  }
  for (const block of blocks) delete block.open;
  return blocks;
}

/** Where a backtick run starting at an index closes: the next run of the same length (binary search). */
function codeSpans(source) {
  const byLength = new Map();
  for (let i = 0; i < source.length;) {
    if (source[i] !== '`') { i += 1; continue; }
    let run = 1;
    while (source[i + run] === '`') run += 1;
    if (!byLength.has(run)) byLength.set(run, []);
    byLength.get(run).push(i);
    i += run;
  }
  return { get(i) {
    let run = 1;
    while (source[i + run] === '`') run += 1;
    const list = byLength.get(run) ?? [];
    let lo = 0; let hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] <= i) lo = mid + 1; else hi = mid; }
    return lo < list.length ? list[lo] : undefined;
  } };
}

/** Deepest strong/em nesting parsed; markers deeper than this stay literal text. */
export const MAX_INLINE_DEPTH = 8;

/** Parse one line into inline nodes: text, code, strong, em. Unmatched delimiters stay text. */
export function parseInline(source, depth = 0) {
  const spans = codeSpans(source);
  const failedFrom = new Map();
  const nodes = [];
  let text = '';
  const flush = () => { if (text) nodes.push({ type: 'text', text }); text = ''; };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\' && i + 1 < source.length && /[\\`*_]/.test(source[i + 1])) { text += source[i + 1]; i += 2; continue; }
    if (ch === '`') {
      let run = 1;
      while (source[i + run] === '`') run += 1;
      const close = spans.get(i);
      if (close !== undefined) {
        let code = source.slice(i + run, close);
        if (/^ .*\S.* $/.test(code)) code = code.slice(1, -1);
        flush(); nodes.push({ type: 'code', text: code }); i = close + run; continue;
      }
      text += '`'.repeat(run); i += run; continue;
    }
    // TASK-HS6-010: an underscore run inside a word (my_var) never opens emphasis.
    if (ch === '_' && i > 0 && /[\p{L}\p{N}]/u.test(source[i - 1])) {
      let run = 1;
      while (source[i + run] === '_') run += 1;
      text += '_'.repeat(run); i += run; continue;
    }
    if ((ch === '*' || ch === '_') && depth < MAX_INLINE_DEPTH) {
      const double = source[i + 1] === ch;
      const marker = double ? ch + ch : ch;
      const from = i + marker.length;
      const close = from >= (failedFrom.get(marker) ?? Infinity) ? -1 : findClose(source, marker, from, spans);
      if (close === -1) failedFrom.set(marker, Math.min(from, failedFrom.get(marker) ?? Infinity));
      if (close !== -1) {
        flush();
        nodes.push({ type: double ? 'strong' : 'em', children: parseInline(source.slice(from, close), depth + 1) });
        i = close + marker.length; continue;
      }
      text += marker; i += marker.length; continue;
    }
    text += ch; i += 1;
  }
  flush();
  return nodes;
}

function findClose(source, marker, from, spans) {
  if (from >= source.length || /\s/.test(source[from])) return -1;
  for (let i = from; i < source.length; i += 1) {
    if (source[i] === '\\') { i += 1; continue; }
    if (source[i] === '`') {
      let run = 1;
      while (source[i + run] === '`') run += 1;
      const close = spans.get(i);
      i = (close === undefined ? i : close) + run - 1;
      continue;
    }
    if (source.startsWith(marker, i) && i > from && !/\s/.test(source[i - 1])) {
      if (marker.length === 1 && source[i + 1] === marker) { i += 1; continue; }
      if (marker[0] === '_' && /\w/.test(source[i + marker.length] ?? '')) continue;
      return i;
    }
  }
  return -1;
}

/** Inline code that looks runnable: a shell prefix, an executable path, or a word with arguments. */
export function commandLike(code) {
  const text = String(code ?? '').trim();
  if (!text) return false;
  if (/^(!|\$|\.\/|\.\.\/|\/)/.test(text)) return true;
  return /^[A-Za-z][\w.+-]*\s+\S/.test(text);
}

function defaultSelect(node) {
  const doc = globalThis.document;
  const selection = globalThis.getSelection?.() ?? doc?.getSelection?.();
  if (!selection || typeof doc?.createRange !== 'function') return false;
  const range = doc.createRange();
  range.selectNodeContents(node);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

/**
 * Copy `text` from `node`: clipboard when the page may use it, otherwise select only the code.
 * Resolves with 'clipboard', 'selected' or 'failed'.
 */
export async function copyCode(text, node, { clipboard = globalThis.navigator?.clipboard,
  secure = globalThis.isSecureContext !== false, select = defaultSelect } = {}) {
  if (secure && typeof clipboard?.writeText === 'function') {
    try { await clipboard.writeText(text); return 'clipboard'; } catch { /* fall back to selection */ }
  }
  try { return select(node) ? 'selected' : 'failed'; } catch { return 'failed'; }
}

function copyButton(code, text, options) {
  let timer = null;
  const label = msg('chat.copy');
  const node = el('button', { type: 'button', class: 'ds-btn ds-btn-secondary chat-copy', 'aria-label': msg('chat.copyLabel'),
    on: { click: async () => {
      const result = await copyCode(text, code, options);
      if (result === 'failed') return;
      node.textContent = msg('chat.copied');
      clearTimeout(timer);
      timer = setTimeout(() => { node.textContent = label; }, 2000);
    } } }, label);
  return node;
}

function renderInline(nodes, options) {
  const out = [];
  for (const node of nodes) {
    if (node.type === 'text') out.push(node.text);
    else if (node.type === 'strong') out.push(el('strong', null, ...renderInline(node.children, options)));
    else if (node.type === 'em') out.push(el('em', null, ...renderInline(node.children, options)));
    else if (node.type === 'code') {
      const code = el('code', { class: 'chat-code-inline' }, node.text);
      out.push(commandLike(node.text) ? el('span', { class: 'chat-code-command' }, code, copyButton(code, node.text, options)) : code);
    }
  }
  return out;
}

function renderLines(lines, options) {
  const out = [];
  lines.forEach((line, index) => {
    if (index) out.push(el('br'));
    out.push(...renderInline(parseInline(line), options));
  });
  return out;
}

function renderCode(text, options) {
  const code = el('code', null, text);
  return el('div', { class: 'chat-code-block' }, el('div', { class: 'chat-code-bar' }, copyButton(code, text, options)),
    el('pre', { class: 'chat-code' }, code));
}

/** A list; an item holds text lines and (TASK-HS6-010) code blocks or one nested list. */
function renderList(block, options) {
  return el(block.ordered ? 'ol' : 'ul', { class: 'chat-list', start: block.ordered && block.start !== 1 ? block.start : null },
    ...block.items.map((item) => {
      const out = [];
      let run = [];
      const flush = () => { if (run.length) out.push(...renderLines(run, options)); run = []; };
      for (const part of item) {
        if (typeof part === 'string') { run.push(part); continue; }
        flush();
        out.push(part.type === 'code' ? renderCode(part.text, options) : renderList(part, options));
      }
      flush();
      return el('li', null, ...out);
    }));
}

/**
 * TASK-CIM-003: the line `nogg ticket chat-send` appends per image (console-chat-images-and-model-switch
 * Decision 1). Only a line exactly of this form whose absolute path lies directly in a `chat-images`
 * directory and names a stored image counts; a look-alike line anywhere else stays text.
 */
export const IMAGE_LINE = /^\[Bild vom Product Owner: (\/(?:[^\n\]]*\/)?chat-images\/[0-9a-f]{32}\.(?:jpg|png))\]$/;

/** Split an owner text into its own text, the number of image lines and their image ids (TASK-CAI-002). */
export function splitImageLines(text) {
  const lines = String(text ?? '').split('\n');
  const ids = [];
  const kept = lines.filter((line) => {
    const match = IMAGE_LINE.exec(line);
    if (!match || match[1].split('/').some((part) => part === '..' || part === '.')) return true;
    ids.push(/([0-9a-f]{32})\.(?:jpg|png)$/.exec(match[1])[1]);
    return false;
  });
  return { text: ids.length ? kept.join('\n').replace(/\n+$/, '') : String(text ?? ''), images: ids.length, ids };
}

/** One "Bild angehängt" chip per image, carrying its id for chat-image-view.js; the path is never shown. */
export function imageChips(count, ids = []) {
  if (!count) return null;
  return el('ul', { class: 'chat-image-chips' },
    ...Array.from({ length: count }, (_, i) => el('li', { class: 'chat-image-chip', 'data-image-id': ids[i] ?? null }, msg('chat.imageAttached'))));
}

/** Render transcript text (already bounded and sanitized) as safe chat DOM. */
export function renderChatMarkdown(text, options = {}) {
  return el('div', { class: 'chat-message-text' }, ...parseChatMarkdown(text).map((block) => {
    if (block.type === 'code') return renderCode(block.text, options);
    if (block.type === 'heading') return el('p', { class: 'chat-heading-text', role: 'heading', 'aria-level': String(block.level) }, ...renderInline(parseInline(block.text), options));
    if (block.type === 'rule') return el('hr', { class: 'chat-rule' });
    if (block.type === 'quote') return el('blockquote', { class: 'chat-quote' }, ...renderLines(block.lines, options));
    if (block.type === 'table') {
      const width = block.head.length;
      const row = (cells, tag) => el('tr', null, ...Array.from({ length: width }, (_, k) => el(tag, null, ...renderInline(parseInline(cells[k] ?? ''), options))));
      return el('div', { class: 'chat-table-box' }, el('table', { class: 'chat-table' },
        el('thead', null, row(block.head, 'th')), el('tbody', null, ...block.rows.map((cells) => row(cells, 'td')))));
    }
    if (block.type === 'list') return renderList(block, options);
    return el('p', null, ...renderLines(block.lines, options));
  }));
}

/**
 * Split a document into its ATX-heading sections (the plan reader, TASK-CAX-004): `[{heading,
 * level, body}]`, where the first section has `heading` null when text precedes the first heading.
 * A `#` line inside a fenced code block is no heading. Pure: the parts are rendered through
 * renderChatMarkdown(), so a heading's text and every body stay text nodes.
 */
export function splitHeadings(text) {
  const sections = [];
  let current = { heading: null, level: 0, lines: [] };
  let fence = null;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const marker = FENCE.exec(line);
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) fence = null;
    } else if (marker && !(marker[1][0] === '`' && marker[2].includes('`'))) {
      fence = marker[1];
    } else {
      const heading = HEADING.match(line);
      if (heading) {
        sections.push(current);
        current = { heading: heading[2], level: heading[1].length, lines: [] };
        continue;
      }
    }
    current.lines.push(line);
  }
  sections.push(current);
  return sections
    .map(({ heading, level, lines }) => ({ heading, level, body: lines.join('\n').replace(/^\n+|\s+$/g, '') }))
    .filter((section) => section.heading !== null || section.body);
}
