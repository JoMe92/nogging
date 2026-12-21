// TASK-CCC-002: render the real Chat panel with the real Console stylesheets in a headless Chromium,
// over the DevTools protocol, at each given phone size. It checks that no jump row sits above the
// transcript, that Zum Anfang is in the compact header, and that the latest pill is
// hidden at the bottom, shown away from it inside the pane and the viewport, never over a bubble,
// and that it reaches the latest message without moving the read cursor. A PNG of each size, taken
// while the reader is away from the bottom, is written to the shots directory.
//
// Usage: node console-chat-layout.mjs <chrome> <web-dir> <index.html> <shots-dir> <WxH>...
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, cp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import assert from 'node:assert/strict';

const [chrome, webDir, indexHtml, shotsDir, ...sizes] = process.argv.slice(2);

// The fixture is a template literal: keep backslashes out of it (a regex escape is lost).
const FIXTURE = `
const say = (t) => { document.getElementById('result').textContent = t; };
try {
  const { el } = await import('/dom.js');
  const { createChatPanel } = await import('/chat.js');
  const { createReplyFlow } = await import('/chat-reply.js');
  // TASK-CPX-001: the real composer; its fetch never sends (no form token, no status, no send).
  const sends = [];
  const reply = createReplyFlow({ target: 'nogg-lead-spec-abc', identity: { agent: 'claude', conversation: 'c' }, deps: {
    fetch: async (url) => { sends.push(String(url)); return { status: 404, json: async () => ({}) }; },
    confirm: () => false, randomUUID: () => crypto.randomUUID() } });
  const identity = { session: 's', agent: 'claude', conversation: 'c' };
  const long = 'Eine längere Nachricht, die über mehrere Zeilen umbricht und bis an den rechten Rand der Blase reicht. ';
  const messages = Array.from({ length: 40 }, (_, i) => ({ cursor: i + 1, sender: i % 2 ? 'owner' : 'agent',
    text: i % 3 ? long.repeat(2) : 'kurz ' + i, time: '2026-12-14T20:01:00Z' }));
  // TASK-CPX-005: one agent message with a long command and a wide table.
  const NL = String.fromCharCode(10);
  messages[0].text = ['## Offene Reviews', '', '~~~sh', './scripts/nogg session launch --agent claude --role lead --bead SPEC-abc '.repeat(4), '~~~', '',
    '| ' + Array.from({ length: 8 }, (_, k) => 'Spalte-mit-langem-Namen-' + k).join(' | ') + ' |', '|' + '---|'.repeat(8),
    '| ' + Array.from({ length: 8 }, (_, k) => 'Wert ' + k).join(' | ') + ' |'].join(NL);
  // TASK-CIM-001: the PO screenshot case, in an owner bubble and in an agent message: a long
  // unbroken word, a long URL, a wide code block, a wide table and a long command.
  const BT = String.fromCharCode(96);
  const wide = ['Unterbrechungsfreies' + 'Wortungetuem'.repeat(12),
    'https://github.com/JoMe92/nogging/pull/1165/files?diff=split&w=1#diff-' + 'a1b2c3d4e5f6'.repeat(8),
    '', '~~~', 'const wide = ' + 'longIdentifierName_'.repeat(12) + ';', '~~~', '',
    '| ' + Array.from({ length: 8 }, (_, k) => 'Breite-Spalte-' + k).join(' | ') + ' |', '|' + '---|'.repeat(8),
    '| ' + Array.from({ length: 8 }, (_, k) => 'Zelle ' + k).join(' | ') + ' |', '',
    BT + './scripts/nogg worktree implement SPEC-hgq41 fix/console-chat-images-and-model-switch --from origin/develop' + BT].join(NL);
  messages[1].text = wide;
  messages[2].text = wide;
  await Promise.all([400, 700].map((weight) => document.fonts.load(weight + ' 16px Poppins')));
  await document.fonts.ready;
  const panel = createChatPanel({ identity, readCursor: 40, isPhone: () => false });
  // TASK-CPY-003: the one-row header of views/chat.js (back, name, dot, overflow); the overflow menu
  // holds Zum Anfang and the details link and is opened for the target checks. TASK-CFT-003: the
  // title is the button that opens the switcher sheet.
  const more = el('details', { class: 'chat-more' }, el('summary', { class: 'chat-more-toggle', 'aria-label': 'Mehr' }, '⋯'),
    el('div', { class: 'chat-more-menu' },
    el('div', { class: 'chat-jump-slot' }, panel.jumps),
      el('a', { class: 'chat-details-link', href: '#' }, '← Sitzungsdetails')));
  const header = el('header', { class: 'chat-header' }, el('a', { class: 'chat-back', href: '#/cockpit', 'aria-label': 'Zurück' }, '←'),
    el('h1', { class: 'chat-heading' }, el('button', { type: 'button', class: 'chat-title', 'aria-haspopup': 'dialog' },
      el('span', { class: 'chat-agent-name' }, 'Lead · Claude'))),
    el('span', { class: 'chat-state', 'data-state': 'connected' }, el('span', { class: 'chat-state-dot', role: 'img', 'aria-label': 'Verbindung: Live' })),
    more, el('p', { class: 'chat-status', role: 'status' }, 'Verbunden. Suche alle drei Sekunden nach neuen Nachrichten.'));
  more.open = true;
  const body = el('div', { class: 'chat-body' }, panel.node,
    el('div', { class: 'chat-dock' }, reply.node));
  const view = el('div', { class: 'chat-view' }, header, body);
  const main = el('main', { class: 'app-main' }, view);
  // The real shell parts around the view; below 768 px views/chat.js marks the shell full screen.
  const appHeader = el('header', { class: 'app-header' }, 'Nogging');
  const rail = el('nav', { class: 'app-rail' }, el('a', { class: 'nav-link', href: '#' }, 'Overview'));
  const bottom = el('nav', { class: 'app-bottom' }, el('a', { class: 'bottom-link', href: '#' }, 'Chat'));
  const shellNode = el('div', { class: 'app-shell', 'data-rail': 'open', 'data-drawer': 'closed' }, appHeader, el('div', { class: 'app-frame' }, rail, main), bottom);
  if (matchMedia('(max-width: 767px)').matches) shellNode.setAttribute('data-chat-full', '');
  document.body.prepend(shellNode);
  const { followVisualViewport } = await import('/chat-viewport.js');
  if (shellNode.hasAttribute('data-chat-full')) followVisualViewport(view, window);
  // TASK-CIM-001: older pages unread, so the conversation's folded first message (the wide text) shows too.
  panel.apply({ identity, first: { cursor: 0, sender: 'owner', text: wide, time: '2026-12-14T20:00:00Z' }, older: 0,
    latest: messages.at(-1), messages, cursor: 40, floor: 1 });
  // Layout reads are synchronous; a short timer lets scroll handlers run (frames can pause headless).
  const frame = () => new Promise((resolve) => setTimeout(resolve, 50));
  await frame(); await frame(); await frame();
  const pane = panel.pane;
  const latest = document.querySelector('.chat-jump-latest');
  const shown = () => !latest.hidden && latest.getBoundingClientRect().width > 0;
  const out = { atBottomHidden: !shown() };
  // TASK-CPY-002: the reader's own scroll (a wheel first) unpins; a programmatic one would not.
  pane.dispatchEvent(new Event('wheel'));
  pane.scrollTop = Math.floor((pane.scrollHeight - pane.clientHeight) / 2);
  pane.dispatchEvent(new Event('scroll'));
  await frame();
  const b = latest.getBoundingClientRect();
  const p = pane.getBoundingClientRect();
  const bubbles = [...document.querySelectorAll('.chat-message')];
  const hit = (r) => {
    const top = Math.max(r.top, p.top), bottom = Math.min(r.bottom, p.bottom);
    return bottom > top && r.left < b.right && r.right > b.left && top < b.bottom && bottom > b.top;
  };
  const agentText = [...document.querySelectorAll('.chat-message-agent .chat-message-text')].map((n) => n.getBoundingClientRect().width);
  const md = document.querySelector('.chat-message-agent .chat-code-block').closest('.chat-message-text');
  const tableBox = md.querySelector('.chat-table-box');
  out.markdown = { code: md.querySelector('.chat-code').getBoundingClientRect().width / md.getBoundingClientRect().width,
    barFirst: md.querySelector('.chat-code-block').firstElementChild.classList.contains('chat-code-bar'),
    tableScrolls: tableBox.scrollWidth > tableBox.clientWidth + 1 && getComputedStyle(tableBox).overflowX === 'auto',
    tableInside: tableBox.getBoundingClientRect().right <= md.getBoundingClientRect().right + 0.5,
    heading: md.querySelectorAll('[role=heading]').length };
  // TASK-CIM-001: no message, and nothing in one, reaches past the pane's right edge.
  const inner = p.right - parseFloat(getComputedStyle(pane).paddingRight) + 0.5;
  const over = [...pane.querySelectorAll('.chat-messages > *, .chat-messages > * *')].filter((n) => {
    if (n.closest('.chat-code, .chat-table-box') && !n.matches('.chat-code, .chat-table-box')) return false;
    const r = n.getBoundingClientRect(); return r.width > 0 && r.right > inner; });
  const boxes = [...pane.querySelectorAll('.chat-message')].filter((m) => m.textContent.includes('Wortungetuem')).flatMap((m) => [...m.querySelectorAll('.chat-code, .chat-table-box')]);
  out.bounded = { over: over.slice(0, 5).map((n) => n.className || n.tagName), count: over.length,
    docScroll: document.documentElement.scrollWidth > innerWidth || document.body.scrollWidth > innerWidth,
    paneScroll: pane.scrollWidth > pane.clientWidth + 1,
    boxes: boxes.length, boxesScroll: boxes.every((n) => n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(n).overflowX)) };
  more.open = false;
  await frame();
  const shown2 = (n) => getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().height > 0;
  out.chrome = { full: shellNode.hasAttribute('data-chat-full'), appHeader: shown2(appHeader), bottom: shown2(bottom),
    rail: shown2(rail), docScrolls: document.documentElement.scrollHeight > innerHeight + 1 };
  Object.assign(out, { headerHeight: Math.round(header.getBoundingClientRect().height),
    paneHeight: Math.round(p.height), agentText: Math.max(...agentText) / p.width,
    docScroll: document.documentElement.scrollWidth > innerWidth });
  more.open = true;
  await frame();
  Object.assign(out, { awayShown: shown(), size: [Math.round(b.width), Math.round(b.height)],
    round: getComputedStyle(latest).borderRadius,
    inPane: b.left >= p.left && b.right <= p.right && b.top >= p.top && b.bottom <= p.bottom,
    inViewport: b.right <= innerWidth && b.bottom <= innerHeight,
    widest: Math.max(...bubbles.map((m) => m.getBoundingClientRect().width)) / p.width,
    covered: bubbles.filter((m) => hit(m.getBoundingClientRect())).length,
    rowInPanel: panel.node.querySelectorAll('.chat-jumps').length,
    startInHeader: header.querySelectorAll('.chat-jump-start').length });
  // SPEC-nvcvi: header and jump controls are 44 px touch targets, and Zum Anfang stays on one line,
  // clear of its neighbours, at every size.
  const start = header.querySelector('.chat-jump-start');
  const box = (n) => n.getBoundingClientRect();
  // TASK-CS2-009: from 768 px the back control is not drawn (the shell has it), so it is no target there.
  const backShown = getComputedStyle(header.querySelector('.chat-back')).display !== 'none';
  out.backShown = backShown;
  const targets = ['.chat-back', '.chat-title', '.chat-jump-start', '.chat-details-link'].filter((s) => s !== '.chat-back' || backShown).map((s) => [s, header.querySelector(s)]);
  const sr = box(start);
  const lineHeight = parseFloat(getComputedStyle(start).lineHeight) || parseFloat(getComputedStyle(start).fontSize) * 1.6;
  const range = document.createRange(); range.selectNodeContents(start);
  const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
  Object.assign(out, { targets: targets.map(([s, n]) => [s, Math.round(box(n).width), Math.round(box(n).height)]),
    latestSize: Math.round(b.height), startLines: lines, startOverflow: start.scrollWidth > start.clientWidth + 1,
    startClear: [header.querySelector('.chat-details-link'), header.querySelector('.chat-status')].every((n) => {
      const r = box(n); return r.right <= sr.left || r.left >= sr.right || r.bottom <= sr.top || r.top >= sr.bottom; }),
    headerInView: box(header).right <= innerWidth + 0.5 });
  // TASK-CCC-003: agent messages full width and frameless, owner messages compact on the right,
  // sender and time small and subdued in both.
  const list = document.querySelector('.chat-messages').getBoundingClientRect();
  const agents = bubbles.filter((m) => m.classList.contains('chat-message-agent'));
  const owners = bubbles.filter((m) => m.classList.contains('chat-message-owner'));
  const bodySize = parseFloat(getComputedStyle(agents[1].querySelector('.chat-message-text')).fontSize);
  Object.assign(out, {
    agentFull: agents.every((m) => Math.abs(m.getBoundingClientRect().width - list.width) < 1),
    agentFrameless: agents.every((m) => { const s = getComputedStyle(m);
      return s.borderLeftWidth === '0px' && s.borderTopWidth === '0px' && s.backgroundColor === 'rgba(0, 0, 0, 0)'; }),
    ownerRight: owners.every((m) => Math.abs(m.getBoundingClientRect().right - list.right) < 1),
    ownerCompact: Math.max(...owners.map((m) => m.getBoundingClientRect().width)) / list.width,
    metaSmall: bubbles.every((m) => { const meta = m.querySelector('.chat-message-meta');
      return meta.getBoundingClientRect().height > 0 && parseFloat(getComputedStyle(meta).fontSize) < bodySize; }),
    senderBold: bubbles.every((m) => Number(getComputedStyle(m.querySelector('.chat-message-sender')).fontWeight) >= 600),
    opaque: bubbles.every((m) => [m, ...m.querySelectorAll('*')].every((n) => getComputedStyle(n).opacity === '1')),
    ownerBorderLight: owners.every((m) => { const c = getComputedStyle(m).borderTopColor;
      return c.startsWith('rgba(') || c.includes(' / '); }) });
  await new Promise((resolve) => { window.__shot = resolve; });
  latest.click();
  await frame();
  Object.assign(out, { reached: pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 3,
    hiddenAfter: !shown(), cursor: panel.cursor });
  // TASK-CPX-001: the idle composer is one compact row in a slim dock.
  const dock = document.querySelector('.chat-dock');
  const row = dock.querySelector('.chat-reply-row');
  const text = dock.querySelector('.chat-reply-text');
  const sendButton = dock.querySelector('.chat-reply-send');
  Object.assign(out, { composer: { state: reply.state, replyButtons: [...dock.querySelectorAll('button')].filter((n) => /Antworten|Reply/.test(n.textContent)).length,
    row: row ? Math.round(box(row).height) : null, dock: Math.round(box(dock).height),
    send: [Math.round(box(sendButton).width), Math.round(box(sendButton).height)], text: Math.round(box(text).height),
    lineHeight: parseFloat(getComputedStyle(text).lineHeight),
    sendInView: box(sendButton).bottom <= innerHeight && box(sendButton).top >= 0, pane: Math.round(box(pane).height) } });
  // The open on-screen keyboard: the runner shrinks the viewport, then the field takes the focus.
  if (location.search.includes('keyboard')) {
    await new Promise((resolve) => { window.__keyboard = resolve; });
    const shell = document.querySelector('.app-shell');
    shell.setAttribute('data-keyboard', 'open');
    text.focus();
    await frame(); await frame();
    const s = box(sendButton);
    out.keyboard = { viewport: [innerWidth, innerHeight], focused: document.activeElement === text,
      send: [Math.round(s.top), Math.round(s.bottom)], sendInView: s.top >= 0 && s.bottom <= innerHeight && s.right <= innerWidth,
      pane: Math.round(box(pane).height), dock: Math.round(box(dock).height), row: Math.round(box(row).height) };
  }
  // TASK-CPY-002: a phone opens a conversation read up to 28 of 40 at the newest message; the divider
  // stays in the transcript, the read cursor has not passed what was shown, and mark read is 44 px.
  const phone = createChatPanel({ identity, readCursor: 28, isPhone: () => true });
  panel.node.replaceWith(phone.node);
  phone.apply({ identity, first: messages[0], latest: messages.at(-1), messages, cursor: 40, floor: 1 });
  await frame(); await frame(); await frame();
  const divider = phone.pane.querySelector('.chat-unread-marker');
  const pr = box(phone.pane);
  const dr = divider && box(divider);
  const mark = divider?.querySelector('.ds-btn');
  const phoneLatest = phone.node.querySelector('.chat-jump-latest');
  out.open = { divider: Boolean(dr), atEnd: phone.pane.scrollTop + phone.pane.clientHeight >= phone.pane.scrollHeight - 3,
    pinned: phone.pinned, cursor: phone.cursor,
    mark: mark ? [Math.round(box(mark).width), Math.round(box(mark).height)] : null,
    latest: [Math.round(box(phoneLatest).width), Math.round(box(phoneLatest).height)] };
  // SPEC-xzop0: the orchestrator composer (attach control, long target label) fits the pane.
  const orch = createReplyFlow({ target: 'nogg-orchestrator-x', identity: { agent: 'claude', conversation: 'o' },
    targetLabel: 'an Orchestrator · nogg-orchestrator-nogging-mit-langem-namen', attach: true, deps: {
      fetch: async (url) => { sends.push(String(url)); return { status: 404, json: async () => ({}) }; },
      confirm: () => false, randomUUID: () => crypto.randomUUID(), images: { tools: {}, thumb: () => '', release: () => {} } } });
  document.querySelector('.chat-dock').replaceChildren(orch.node);
  await frame(); await frame();
  const orow = orch.node.querySelector('.chat-reply-row');
  const osend = orch.node.querySelector('.chat-reply-send');
  const otext = orch.node.querySelector('.chat-reply-text');
  const ob = box(osend);
  out.orchestrator = { attach: Boolean(orch.node.querySelector('.chat-reply-attach')),
    rowFits: box(orow).right <= innerWidth + 1 && orow.scrollWidth <= orow.clientWidth + 1,
    sendInView: ob.left >= 0 && ob.right <= innerWidth && ob.top >= 0 && ob.bottom <= innerHeight,
    text: Math.round(box(otext).width), row: Math.round(box(orow).width),
    docScroll: document.documentElement.scrollWidth > innerWidth };
  out.sends = sends.filter((u) => !u.includes('/chat-voice/status'));
  say(JSON.stringify(out));
} catch (error) { say(JSON.stringify({ error: String(error?.stack ?? error) })); }
`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

async function main() {
  const site = await mkdtemp(join(tmpdir(), 'chat-layout-'));
  const profile = await mkdtemp(join(tmpdir(), 'chat-layout-profile-'));
  await cp(webDir, site, { recursive: true });
  const links = (await readFile(indexHtml, 'utf8')).split('\n').filter((l) => l.includes('rel="stylesheet"')).join('\n');
  await writeFile(join(site, 'chat-layout.html'), `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">\n${links}\n</head>
<body><pre id="result"></pre><script type="module">${FIXTURE}</script></body></html>`);
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    try {
      const body = await readFile(join(site, path));
      res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = spawn(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let log = '';
      const timer = setTimeout(() => reject(new Error('Chromium did not start: ' + log.slice(-400))), 60000);
      browser.stderr.on('data', (chunk) => {
        log += chunk;
        const found = /DevTools listening on (ws:\/\/\S+)/.exec(log);
        if (found) { clearTimeout(timer); resolve(found[1]); }
      });
      browser.on('exit', () => reject(new Error('Chromium exited: ' + log.slice(-400))));
    });
    const port = new URL(endpoint).port;
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.id && pending.has(data.id)) { pending.get(data.id)(data); pending.delete(data.id); }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, (data) => (data.error ? reject(new Error(method + ': ' + data.error.message)) : resolve(data.result)));
      ws.send(JSON.stringify({ id: n, method, params }));
    });
    const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    const until = async (expression, what) => {
      for (let i = 0; i < 200; i += 1) {
        if (await evaluate(expression)) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('timed out waiting for ' + what + ': ' + await evaluate("document.getElementById('result')?.textContent"));
    };
    await send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    for (const spec of sizes) {
      // `WxH` or `WxH:KH` (TASK-CPX-001): KH is the visible height with the on-screen keyboard open.
      const [size, keyboardHeight] = spec.split(':');
      const [width, height] = size.split('x').map(Number);
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await send('Page.navigate', { url: `${origin}/chat-layout.html?${size}${keyboardHeight ? '&keyboard' : ''}` });
      await until("typeof window.__shot === 'function' || /^[{]/.test(document.getElementById('result')?.textContent ?? '')", 'the away-from-bottom state');
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      const png = Buffer.from(shot.data, 'base64');
      await writeFile(join(shotsDir, `chat-${size}.png`), png);
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height], 'the screenshot has the viewport size');
      await evaluate('window.__shot?.()');
      if (keyboardHeight) {
        await until("typeof window.__keyboard === 'function' || /^[{]/.test(document.getElementById('result')?.textContent ?? '')", 'the keyboard step');
        await send('Emulation.setDeviceMetricsOverride', { width, height: Number(keyboardHeight), deviceScaleFactor: 1, mobile: true });
        await new Promise((resolve) => setTimeout(resolve, 100));
        await evaluate('window.__keyboard?.()');
      }
      await until("/^[{]/.test(document.getElementById('result')?.textContent ?? '')", 'the fixture result');
      const r = JSON.parse(await evaluate("document.getElementById('result').textContent"));
      assert.equal(r.error, undefined, r.error);
      const bd = r.bounded;
      assert.ok(bd.count === 0 && !bd.docScroll && !bd.paneScroll, `every message lies within the pane at ${size}: ${JSON.stringify(bd)}`);
      assert.ok(bd.boxes >= 2 && (bd.boxesScroll || width > 767), `wide code and table scroll in their own box at ${size}: ${JSON.stringify(bd)}`);
      assert.equal(r.rowInPanel, 0, 'no jump row above the transcript');
      const o = r.open;
      assert.ok(o.divider && o.atEnd && o.pinned && o.cursor < 40, `a phone open lands at the newest message, keeps the divider and reads nothing unseen at ${size}: ${JSON.stringify(o)}`);
      assert.ok(o.mark && o.mark[0] >= 44 && o.mark[1] >= 44, `mark read is a 44 px target at ${size}: ${JSON.stringify(o)}`);
      assert.equal(r.startInHeader, 1, 'Zum Anfang is in the compact header');
      assert.ok(r.atBottomHidden, 'at the bottom the latest control is hidden');
      assert.ok(r.awayShown && r.inPane && r.inViewport, `away from the bottom it shows, reachable, in the pane: ${JSON.stringify(r)}`);
      assert.ok(r.size[0] >= 44 && r.size[1] >= 44 && r.size[1] <= 48 && r.round === '999px', `a 44 px pill: ${JSON.stringify(r)}`);
      assert.ok(r.widest > 0.6, `bubbles carry rendered text, so the overlap check means something: ${JSON.stringify(r)}`);
      // TASK-CPX-004: the latest control floats over the content's end corner (no reserved gutter).
      assert.ok(r.headerHeight <= 52, `the header is one row at ${size}: ${JSON.stringify(r)}`);
      assert.ok(r.agentText >= 0.9 || width > 767, `agent text takes at least 90 % of the pane at ${size}: ${r.agentText}`);
      assert.ok(!r.docScroll, `no horizontal document scroll at ${size}`);
      const m = r.markdown;
      assert.ok(m.code >= 0.9 && m.barFirst && m.heading === 1, `the code block spans the message with its copy row above at ${size}: ${JSON.stringify(m)}`);
      assert.ok(m.tableInside && (m.tableScrolls || width > 767), `the table scrolls inside its own box at ${size}: ${JSON.stringify(m)}`);
      // TASK-CPY-003: a phone conversation is full screen; desktop keeps the shell and its rail.
      const ch = r.chrome;
      if (width <= 767) assert.ok(ch.full && !ch.appHeader && !ch.bottom, `no app header or bottom bar at ${size}: ${JSON.stringify(ch)}`);
      else assert.ok(!ch.full && ch.appHeader, `desktop keeps the shell at ${size}: ${JSON.stringify(ch)}`);
      if (width >= 1024) assert.ok(ch.rail, `the rail stays at ${size}: ${JSON.stringify(ch)}`);
      const transcript = r.paneHeight;
      if (size === '390x844') assert.ok(transcript >= 650, `the transcript is at least 650 px at 390x844: ${transcript}`);
      if (size === '1366x860') assert.ok(transcript >= 520, `the desktop transcript is not shorter than 520 px: ${transcript}`);
      assert.equal(r.backShown, width <= 767, `the chat back control shows only below 768 px at ${size}`);
      for (const [selector, w, h] of r.targets) assert.ok(w >= 44 && h >= 44, `${selector} is a 44 px target at ${size}: ${w}x${h}`);
      assert.ok(r.latestSize >= 44, `the latest control is 44 px at ${size}: ${r.latestSize}`);
      assert.ok(r.startLines === 1 && !r.startOverflow, `Zum Anfang stays on one line at ${size}: ${JSON.stringify(r)}`);
      assert.ok(r.startClear && r.headerInView, `Zum Anfang touches no neighbour and the header fits at ${size}: ${JSON.stringify(r)}`);
      assert.ok(r.reached && r.hiddenAfter, `it reaches the latest message and hides again: ${JSON.stringify(r)}`);
      assert.equal(r.cursor, 40, 'jumping does not change the read cursor');
      assert.ok(r.agentFull && r.agentFrameless, `agent messages are full width without a frame: ${JSON.stringify(r)}`);
      assert.ok(r.ownerRight && r.ownerCompact <= 0.9, `owner messages are compact and right-aligned: ${JSON.stringify(r)}`);
      assert.ok(r.metaSmall, 'sender and time stay visible in smaller text');
      assert.ok(r.senderBold && r.opaque, `the sender is clear and no message text is faded: ${JSON.stringify(r)}`);
      assert.ok(r.ownerBorderLight, `owner bubbles have a light, translucent border: ${JSON.stringify(r)}`);
      // TASK-CPX-001: the composer is there at once, one compact row in a slim dock, and sends nothing.
      const c = r.composer;
      assert.ok(c.state === 'ready' && c.replyButtons === 0, `the composer is drawn at once, no Reply step: ${JSON.stringify(c)}`);
      if (width <= 767) {
        assert.ok(c.text >= 3 * c.lineHeight, `the phone field starts at least three lines tall at ${size}: ${JSON.stringify(c)}`);
        assert.ok(c.row !== null && c.row <= 0.4 * height + 1, `the phone row stays within the 40dvh cap at ${size}: ${JSON.stringify(c)}`);
        assert.ok(c.dock <= 0.4 * height + 18, `the phone dock stays compact at ${size}: ${JSON.stringify(c)}`);
      } else {
        assert.ok(c.row !== null && c.row <= 72, `the idle composer row is at most 72 px at ${size}: ${JSON.stringify(c)}`);
        assert.ok(c.dock <= 73, `the idle dock is at most 72 px plus its border at ${size}: ${JSON.stringify(c)}`);
      }
      assert.ok(c.send[0] >= 44 && c.send[1] >= 44 && c.sendInView, `send is a visible 44 px control at ${size}: ${JSON.stringify(c)}`);
      assert.deepEqual(r.sends, [], 'the composer sends nothing on its own');
      const oc = r.orchestrator;
      assert.ok(oc.attach && oc.rowFits && oc.sendInView && !oc.docScroll && oc.text >= 0.5 * oc.row,
        `the orchestrator composer with attach and target label fits the pane at ${size}: ${JSON.stringify(oc)}`);
      if (keyboardHeight) {
        const k = r.keyboard;
        assert.deepEqual(k.viewport, [width, Number(keyboardHeight)], `the keyboard viewport is emulated: ${JSON.stringify(k)}`);
        assert.ok(k.sendInView, `with the keyboard open send lies inside the viewport at ${size}:${keyboardHeight}: ${JSON.stringify(k)}`);
        assert.ok(k.pane >= 200, `with the keyboard open the transcript keeps at least 200 px at ${size}:${keyboardHeight}: ${JSON.stringify(k)}`);
      }
      console.log(`ok   - chat layout render at ${size} (screenshot ${join(shotsDir, `chat-${size}.png`)})`);
    }
    ws.close();
  } finally {
    browser.kill();
    server.close();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await rm(site, { recursive: true, force: true });
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

await main();
