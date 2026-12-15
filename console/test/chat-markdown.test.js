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
