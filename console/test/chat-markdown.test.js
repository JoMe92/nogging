// TASK-CCC-001: Console chat renders a safe Markdown subset and copies only displayed code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeNode, findAll, textOf } from './helpers/fake-dom.js';
import { MAX_INLINE_DEPTH, commandLike, copyCode, parseChatMarkdown, parseInline, renderChatMarkdown } from '../web/chat-markdown.js';
import { safeChatText } from '../web/chat.js';

const ALLOWED = new Set(['div', 'p', 'br', 'strong', 'em', 'code', 'pre', 'ul', 'ol', 'li', 'span', 'button']);
const tags = (root) => findAll(root, () => true).map((node) => node.tag);
const buttons = (root) => findAll(root, (node) => node.tag === 'button');
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('rendered chat shows each supported Markdown element', () => {
  const root = renderChatMarkdown('First **bold** and *it* and `x`\nsecond line\n\n- one\n- two\n\n3. three\n4. four\n\n```sh\necho  hi\n  ls\n```');
  const all = tags(root);
  for (const tag of ['p', 'br', 'strong', 'em', 'code', 'pre', 'ul', 'ol', 'li']) assert.ok(all.includes(tag), tag);
  assert.equal(findAll(root, (n) => n.tag === 'strong')[0].textContent, 'bold');
  assert.equal(findAll(root, (n) => n.tag === 'em')[0].textContent, 'it');
  assert.equal(findAll(root, (n) => n.tag === 'ol')[0].attrs.start, '3');
  assert.equal(findAll(root, (n) => n.tag === 'pre')[0].textContent, 'echo  hi\n  ls');
  assert.equal(findAll(root, (n) => n.tag === 'li').length, 4);
});

test('hostile HTML, links and images stay inert text', () => {
  const source = '<img src=x onerror=alert(1)> [link](https://evil) ![img](https://x/y.png) <script>bad()</script>';
  const root = renderChatMarkdown(safeChatText(source));
  for (const tag of tags(root)) assert.ok(ALLOWED.has(tag), tag);
  assert.ok(!tags(root).some((tag) => ['a', 'img', 'script'].includes(tag)));
  assert.equal(textOf(root), source);
  for (const node of findAll(root, () => true)) {
    for (const name of Object.keys(node.attrs)) assert.ok(['class', 'type', 'aria-label', 'start'].includes(name), name);
  }
  assert.deepEqual(parseChatMarkdown('**unclosed and _half'), [{ type: 'paragraph', lines: ['**unclosed and _half'] }]);
});

test('fenced blocks and command-like inline code get a copy control; other code does not', () => {
  for (const text of ['!ls', '$ make', './scripts/nogg recover', '../x', '/usr/bin/env', 'git status']) assert.ok(commandLike(text), text);
  for (const text of ['foo', 'TASK-1', '', '  ']) assert.ok(!commandLike(text), text);
  const root = renderChatMarkdown('Run `git status` not `foo`\n\n```\nmake test\n```');
  const copies = buttons(root);
  assert.equal(copies.length, 2);
  for (const node of copies) {
    assert.equal(node.textContent, 'Kopieren');
    assert.match(node.attrs.class, /chat-copy/);
    assert.ok(!findAll(node, (n) => n.tag === 'code').length, 'button stays outside code');
  }
});

test('each code control copies exactly the displayed code through the clipboard', async () => {
  const written = [];
  const clipboard = { writeText: async (text) => { written.push(text); } };
  const root = renderChatMarkdown('Use `` ./run --a `b` `` then\n\n```bash\n  a  b\nc\n```', { clipboard, secure: true });
  for (const node of buttons(root)) { node.listeners.click[0](); await tick(); }
  assert.deepEqual(written, ['./run --a `b`', '  a  b\nc']);
  for (const node of buttons(root)) assert.equal(node.textContent, 'Kopiert');
});

test('selection fallback selects only the code on HTTP, without the API, or on a denied write', async () => {
  const node = new FakeNode('code');
  const selected = [];
  const select = (target) => { selected.push(target); return true; };
  const denied = { writeText: async () => { throw new Error('denied'); } };
  const never = { writeText: async () => { throw new Error('must not be called'); } };
  assert.equal(await copyCode('x', node, { clipboard: never, secure: false, select }), 'selected');
  assert.equal(await copyCode('x', node, { clipboard: undefined, secure: true, select }), 'selected');
  assert.equal(await copyCode('x', node, { clipboard: denied, secure: true, select }), 'selected');
  assert.deepEqual(selected, [node, node, node]);
  assert.equal(await copyCode('x', node, { clipboard: undefined, select: () => false }), 'failed');
  const root = renderChatMarkdown('```\nls -la\n```', { clipboard: undefined, select });
  const [copy] = buttons(root);
  copy.listeners.click[0](); await tick();
  assert.equal(selected.at(-1).tag, 'code');
  assert.equal(selected.at(-1).textContent, 'ls -la');
  assert.equal(copy.textContent, 'Kopiert');
});

test('a hostile 12 KiB line parses quickly and CRLF fences close', () => {
  const runs = Array.from({ length: 100 }, (_, k) => '`'.repeat(100 - k)).join(' ');
  const hostile = (runs + ' ' + '*a _b '.repeat(2000)).slice(0, 12 * 1024);
  const started = performance.now();
  renderChatMarkdown(hostile);
  renderChatMarkdown('**'.repeat(6000));
  assert.ok(performance.now() - started < 500, 'parse stays near-linear');
  assert.deepEqual(parseChatMarkdown('```\r\nls\r\n```\r\nafter'), [{ type: 'code', text: 'ls' }, { type: 'paragraph', lines: ['after'] }]);
  assert.equal(textOf(renderChatMarkdown('a `` 1` `` b')), 'a 1` b');
});

// SPEC-17frj: hostile inline input stays bounded and inert.
const depthOf = (nodes) => Math.max(0, ...nodes.map((n) => (n.children ? 1 + depthOf(n.children) : 0)));

test('inline emphasis nesting is capped and deeper markers stay text', () => {
  const deep = '*'.repeat(40) + 'x' + '*'.repeat(40);
  assert.ok(depthOf(parseInline(deep)) <= MAX_INLINE_DEPTH);
  const huge = '**a '.repeat(3000) + 'z' + ' b**'.repeat(3000);
  const nodes = parseInline(huge);
  assert.ok(depthOf(nodes) <= MAX_INLINE_DEPTH);
  const root = renderChatMarkdown(huge);
  assert.equal(textOf(root).replace(/\*/g, '').length, huge.replace(/\*/g, '').length);
});

test('nested ******x****** renders bounded emphasis around x', () => {
  const root = renderChatMarkdown('******x******');
  assert.ok(textOf(root).includes('x'));
  assert.ok(findAll(root, (n) => n.tag === 'strong' || n.tag === 'em').length > 0);
  assert.ok(depthOf(parseInline('******x******')) <= MAX_INLINE_DEPTH);
});

test('javascript: and data: markdown links stay inert text', () => {
  for (const source of ['[x](javascript:alert(1))', '[y](data:text/html,<script>alert(1)</script>)', '<a href="javascript:alert(1)">z</a>']) {
    const root = renderChatMarkdown(safeChatText(source));
    assert.ok(!tags(root).some((tag) => ['a', 'script', 'iframe'].includes(tag)), source);
    for (const node of findAll(root, () => true)) assert.ok(!('href' in (node.attrs ?? {})), source);
    assert.equal(textOf(root), source);
  }
});

test('entity text such as &lt; is shown literally, not decoded', () => {
  const source = '&lt;script&gt;alert(1)&lt;/script&gt; &#60;b&#62;';
  const root = renderChatMarkdown(source);
  assert.equal(textOf(root), source);
  assert.ok(!tags(root).includes('script'));
});

test('failedFrom memo: unmatched markers fail once and keep later text literal', () => {
  const lone = '*a '.repeat(20000);
  assert.deepEqual(parseInline(lone), [{ type: 'text', text: lone }]);
  // A failed marker of one kind must not suppress a later valid pair of another kind.
  const nodes = parseInline('_ x _ then **bold**');
  assert.deepEqual(nodes, [{ type: 'text', text: '_ x _ then ' }, { type: 'strong', children: [{ type: 'text', text: 'bold' }] }]);
});

// TASK-CAX-004: the plan reader splits a document at its headings; a `#` line in a code block is
// no heading, and markup in a heading or a body stays text.
test('a plan document splits at its headings and markup stays text', async () => {
  const { splitHeadings } = await import('../web/chat-markdown.js');
  const text = 'Intro line.\n\n## Why\n\nBecause <img src=x onerror=alert(1)>.\n\n```sh\n# not a heading\n```\n\n### 1. <b>One</b> ###\nBody.';
  const sections = splitHeadings(text);
  assert.deepEqual(sections.map((s) => [s.heading, s.level]), [[null, 0], ['Why', 2], ['1. <b>One</b>', 3]]);
  assert.match(sections[1].body, /# not a heading/);
  const root = renderChatMarkdown(sections[1].body);
  assert.ok(tags(root).every((tag) => ALLOWED.has(tag)), 'no element beyond the safe subset');
  assert.match(textOf(root), /<img src=x onerror=alert\(1\)>/);
  assert.deepEqual(splitHeadings(''), []);
});

// TASK-CPX-005: headings, pipe tables, quotes and rules render as safe elements; code has its copy row above.
const BLOCK_TAGS = new Set([...ALLOWED, 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td']);

test('a heading, a table, a quote and a rule parse to their blocks and render without literal markers', () => {
  const source = '## Offene Reviews\n\n| Bead | Stand |\n| --- | :-: |\n| `SPEC-1` | *offen* |\n| b | **zu** |\n\n> zitiert\n> weiter\n\n---\nEnde';
  assert.deepEqual(parseChatMarkdown(source).map((b) => b.type), ['heading', 'table', 'quote', 'rule', 'paragraph']);
  const root = renderChatMarkdown(source);
  for (const tag of tags(root)) assert.ok(BLOCK_TAGS.has(tag), tag);
  const heading = findAll(root, (n) => n.attrs.role === 'heading')[0];
  assert.equal(heading.textContent, 'Offene Reviews');
  assert.equal(heading.attrs['aria-level'], '2');
  assert.ok(!textOf(root).includes('##') && !textOf(root).includes('|'));
  assert.equal(findAll(root, (n) => n.tag === 'th').length, 2);
  const cells = findAll(root, (n) => n.tag === 'td');
  assert.equal(cells.length, 4);
  assert.equal(findAll(cells[0], (n) => n.tag === 'code')[0].textContent, 'SPEC-1');
  assert.equal(findAll(cells[1], (n) => n.tag === 'em')[0].textContent, 'offen');
  assert.equal(findAll(cells[3], (n) => n.tag === 'strong')[0].textContent, 'zu');
  assert.equal(findAll(root, (n) => n.tag === 'blockquote')[0].textContent, 'zitiertweiter');
  assert.equal(findAll(root, (n) => n.tag === 'hr').length, 1);
  const box = findAll(root, (n) => n.attrs.class === 'chat-table-box')[0];
  assert.equal(box.children[0].tag, 'table', 'the table sits in its own scroll box');
  // Every heading level shares the one style.
  const levels = renderChatMarkdown('# a\n###### b');
  assert.deepEqual(findAll(levels, (n) => n.attrs.role === 'heading').map((n) => n.attrs.class), ['chat-heading-text', 'chat-heading-text']);
});

test('a line of pipes without a separator row stays a paragraph', () => {
  assert.deepEqual(parseChatMarkdown('a | b\nc | d'), [{ type: 'paragraph', lines: ['a | b', 'c | d'] }]);
  assert.deepEqual(parseChatMarkdown('| a | b |\n| --- |').map((b) => b.type), ['paragraph']);
  assert.equal(findAll(renderChatMarkdown('| a | b |'), (n) => n.tag === 'table').length, 0);
});

test('HTML, an image and a Markdown link inside the new blocks stay text and create no element', () => {
  const source = '# <b>x</b> [l](https://e)\n\n| <img src=x> | ![i](https://x/y.png) |\n|---|---|\n| <script>a()</script> | [k](javascript:x) |\n\n> <a href=x>q</a>';
  const root = renderChatMarkdown(safeChatText(source));
  for (const tag of tags(root)) assert.ok(BLOCK_TAGS.has(tag), tag);
  for (const text of ['<b>x</b> [l](https://e)', '<img src=x>', '![i](https://x/y.png)', '<script>a()</script>', '[k](javascript:x)', '<a href=x>q</a>']) {
    assert.ok(textOf(root).includes(text), text);
  }
  for (const node of findAll(root, () => true)) {
    for (const name of Object.keys(node.attrs)) assert.ok(['class', 'type', 'aria-label', 'start', 'role', 'aria-level'].includes(name), name);
  }
});

test('an oversized table is bounded and keeps its surplus as text', async () => {
  const { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } = await import('../web/chat-markdown.js');
  const wide = Array.from({ length: MAX_TABLE_COLUMNS + 5 }, (_, k) => 'c' + k).join(' | ');
  const sep = Array.from({ length: MAX_TABLE_COLUMNS + 5 }, () => '-').join(' | ');
  const body = Array.from({ length: MAX_TABLE_ROWS + 20 }, (_, k) => 'r' + k + ' | x').join('\n');
  const blocks = parseChatMarkdown(`${wide}\n${sep}\n\n| a | b |\n|---|---|\n${body}\n| y | z | extra | more |`);
  assert.equal(blocks[0].head.length, MAX_TABLE_COLUMNS, 'a wide table keeps at most the column cap');
  assert.ok(blocks[0].head.at(-1).endsWith(`c${MAX_TABLE_COLUMNS + 4}`), 'surplus header cells join the last one');
  const table = blocks[1];
  assert.equal(table.type, 'table');
  assert.equal(table.rows.length, MAX_TABLE_ROWS);
  assert.equal(blocks[2].type, 'paragraph');
  assert.equal(blocks[2].lines.length, 21);
  const fat = parseChatMarkdown('| a | b |\n|---|---|\n| 1 | 2 | 3 | 4 |')[0];
  assert.deepEqual(fat.rows[0], ['1', '2 | 3 | 4']);
  const root = renderChatMarkdown(`${wide}\n${wide.replace(/c\d+/g, '-')}`);
  assert.equal(findAll(root, (n) => n.tag === 'th').length, MAX_TABLE_COLUMNS);
  assert.ok(textOf(root).includes(`c${MAX_TABLE_COLUMNS + 4}`));
});

test('a code block has its copy row before the pre and copies exactly the code', async () => {
  const root = renderChatMarkdown('```sh\necho  hi | x\n```');
  const block = findAll(root, (n) => n.attrs.class === 'chat-code-block')[0];
  assert.deepEqual(block.children.map((n) => n.tag), ['div', 'pre']);
  assert.equal(block.children[0].attrs.class, 'chat-code-bar');
  const copied = [];
  const node = renderChatMarkdown('```\nmake  test\n```', { clipboard: { writeText: async (t) => { copied.push(t); } }, secure: true });
  buttons(node)[0].listeners.click[0]();
  await tick();
  assert.deepEqual(copied, ['make  test']);
});

test('TASK-AIJ-002: a long blank run in a heading or table separator parses in linear time', () => {
  const timed = (text) => { const started = Date.now(); parseChatMarkdown(text); return Date.now() - started; };
  assert.ok(timed('# a' + ' '.repeat(100000) + 'x') < 2000, 'heading with blanks');
  assert.ok(timed('# a' + '\t'.repeat(100000) + 'x') < 2000, 'heading with tabs');
  assert.ok(timed('# ' + ' '.repeat(100000) + '\u2028') < 2000, 'heading ending in U+2028');
  assert.ok(timed('# ' + ' '.repeat(100000) + '\r') < 2000, 'heading ending in a lone CR');
  assert.ok(timed('# ' + ' \t'.repeat(50000) + '\u2029x') < 2000, 'heading with mixed blanks and tabs');
  assert.ok(timed('| a |\n-' + ' '.repeat(100000) + 'x') < 2000, 'table separator with blanks');
});

test('TASK-AIK-004: a long table separator row parses in linear time', () => {
  const timed = (text) => { const started = Date.now(); parseChatMarkdown(text); return Date.now() - started; };
  assert.ok(timed('| a |\n' + '|-  '.repeat(25000) + 'x') < 2000, 'separator of dashes and blanks');
  assert.ok(timed('| a |\n' + '|:-:\t'.repeat(25000) + 'x') < 2000, 'separator of aligned cells and tabs');
});

test('TASK-AIJ-002: headings and table separators render as before', () => {
  const head = (t) => parseChatMarkdown(t)[0];
  assert.deepEqual(head('# Titel ##'), { type: 'heading', level: 1, text: 'Titel' });
  assert.deepEqual(head('#  Titel  '), { type: 'heading', level: 1, text: 'Titel' });
  assert.deepEqual(head('# a #b'), { type: 'heading', level: 1, text: 'a #b' });
  assert.notEqual(head('###').type, 'heading');
  assert.notEqual(head('####### x').type, 'heading');
  assert.notEqual(head('# a\u2028b').type, 'heading');
  assert.notEqual(head('# a\rb').type, 'heading');
  assert.equal(head('| a | b |\n| :-- | --: |\n| 1 | 2 |').type, 'table');
  assert.equal(head('| a | b |\n|  -  |   -   |').type, 'table');
  assert.notEqual(head('| a |\n| - x |').type, 'table');
});

test('a pathological quote or pipe line stays bounded', () => {
  const started = Date.now();
  const deep = renderChatMarkdown('>'.repeat(20000) + ' tief\n' + '> x\n'.repeat(5000));
  assert.equal(findAll(deep, (n) => n.tag === 'blockquote').length, 1, 'quotes never nest');
  const pipes = parseChatMarkdown('|'.repeat(50000) + '\n' + '|-'.repeat(20000) + '|');
  assert.ok(pipes.length >= 1);
  assert.ok(Date.now() - started < 2000, 'parsing stays linear');
});

// TASK-CIM-003: a sent image shows as a chip in the owner bubble, never as its path.
test('an image line inside chat-images renders as Bild angehängt, a look-alike line outside it renders as text', async () => {
  const { messageNode } = await import('../web/chat-rows.js');
  const { splitImageLines } = await import('../web/chat-markdown.js');
  const id = '0123456789abcdef0123456789abcdef';
  const inside = `/home/po/repo/state/chat-images/${id}.jpg`;
  const text = `Schau mal\n[Bild vom Product Owner: ${inside}]\n[Bild vom Product Owner: ${inside.replace('.jpg', '.png')}]`;
  const node = messageNode({ cursor: 1, sender: 'owner', text }, 'claude', false, {});
  const chips = findAll(node, (n) => String(n.getAttribute?.('class') ?? '').split(' ').includes('chat-image-chip'));
  assert.equal(chips.length, 2);
  assert.ok(chips.every((chip) => textOf(chip) === 'Bild angehängt'));
  assert.ok(!textOf(node).includes(inside) && !textOf(node).includes('chat-images'), 'the path is never shown');
  assert.ok(textOf(node).includes('Schau mal'));
  for (const look of [
    `[Bild vom Product Owner: /tmp/${id}.jpg]`, // not in chat-images
    `[Bild vom Product Owner: /x/chat-images/../secret/${id}.jpg]`,
    `[Bild vom Product Owner: /x/chat-images/sub/${id}.jpg]`,
    `[Bild vom Product Owner: /x/my-chat-images/${id}.jpg]`,
    `[Bild vom Product Owner: relative/chat-images/${id}.jpg]`,
    `[Bild vom Product Owner: /x/chat-images/${id}.gif]`,
    ` [Bild vom Product Owner: ${inside}]`, // not exactly the line
    `Bild: [Bild vom Product Owner: ${inside}]`,
  ]) {
    assert.deepEqual(splitImageLines(look), { text: look, images: 0, ids: [] }, look);
    const plain = messageNode({ cursor: 2, sender: 'owner', text: look }, 'claude', false, {});
    assert.equal(findAll(plain, (n) => String(n.getAttribute?.('class') ?? '').includes('chat-image-chip')).length, 0, look);
  }
  // Only the owner's bubble turns the line into a chip; an agent quoting it stays text.
  const agent = messageNode({ cursor: 3, sender: 'agent', text }, 'claude', false, {});
  assert.ok(textOf(agent).includes(inside));
  assert.deepEqual(splitImageLines(`[Bild vom Product Owner: ${inside}]`), { text: '', images: 1, ids: ['0123456789abcdef0123456789abcdef'] });
});

// TASK-HS6-010: four common shapes render as written.
test('TASK-HS6-010: a table right after a paragraph line is a table', () => {
  const blocks = parseChatMarkdown('Übersicht:\n| a | b |\n|---|---|\n| 1 | 2 |');
  assert.deepEqual(blocks, [{ type: 'paragraph', lines: ['Übersicht:'] }, { type: 'table', head: ['a', 'b'], rows: [['1', '2']] }]);
  assert.deepEqual(parseChatMarkdown('a | b\nc | d'), [{ type: 'paragraph', lines: ['a | b', 'c | d'] }]);
});

test('TASK-HS6-010: a one-level nested list renders as a list inside its item', () => {
  const root = renderChatMarkdown('- eins\n  - unter a\n  - unter b\n- zwei\n\n1. erst\n   - drin');
  const outer = findAll(root, (n) => n.tag === 'ul')[0];
  assert.equal(outer.children.length, 2);
  const inner = findAll(outer.children[0], (n) => n.tag === 'ul');
  assert.equal(inner.length, 1);
  assert.deepEqual(inner[0].children.map(textOf), ['unter a', 'unter b']);
  assert.equal(textOf(outer.children[1]), 'zwei');
  const ol = findAll(root, (n) => n.tag === 'ol')[0];
  assert.equal(findAll(ol, (n) => n.tag === 'ul').length, 1);
  // Deeper levels stay in the one nested list, never a third level.
  const deep = renderChatMarkdown('- a\n  - b\n    - c');
  assert.equal(findAll(deep, (n) => n.tag === 'ul').length, 2);
});

test('TASK-HS6-010: a fence indented in a list item is a code block in that item', () => {
  const root = renderChatMarkdown('1. Lauf:\n    ```sh\n    make  test\n      ls\n    ```\n2. danach');
  const ol = findAll(root, (n) => n.tag === 'ol')[0];
  assert.equal(ol.children.length, 2);
  const pre = findAll(ol.children[0], (n) => n.tag === 'pre');
  assert.equal(pre.length, 1);
  assert.equal(pre[0].textContent, 'make  test\n  ls');
  assert.equal(textOf(ol.children[1]), 'danach');
});

test('TASK-HS6-010: an underscore inside a word stays text', () => {
  assert.deepEqual(parseInline('my_var and other_thing'), [{ type: 'text', text: 'my_var and other_thing' }]);
  assert.deepEqual(parseInline('set snake_case_name and a_b_c'), [{ type: 'text', text: 'set snake_case_name and a_b_c' }]);
  assert.deepEqual(parseInline('_it_ and __bold__').map((n) => n.type), ['em', 'text', 'strong']);
});

test('TASK-HS6-010: 128 KiB of hostile input stays fast', () => {
  const size = 128 * 1024;
  const inputs = ['a_'.repeat(size / 2), '- x\n  - y\n'.repeat(size / 10), '- x\n    ```\n'.repeat(size / 12),
    'p\n| a |\n'.repeat(size / 9), ' '.repeat(size) + '- x'];
  for (const text of inputs) {
    const started = Date.now();
    renderChatMarkdown(text);
    assert.ok(Date.now() - started < 2000, text.slice(0, 12));
  }
});
