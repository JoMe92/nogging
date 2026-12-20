// Contract tests: two deliberate source-text checks (design Decisions 2 and 4) and the shape of
// the shell. They read the Console's own files; none of them runs the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { CONSOLE_DIR } from './helpers/root.js';

function files(dir, keep = () => true) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (keep(full)) found.push(full);
    }
  };
  walk(dir);
  return found.sort();
}

const SOURCE = ['bin', 'server', 'web'].flatMap((dir) => files(join(CONSOLE_DIR, dir), (f) => extname(f) === '.js'));
const rel = (file) => relative(CONSOLE_DIR, file);
const read = (file) => readFileSync(file, 'utf8');

test('Only one module starts processes', () => {
  const importers = SOURCE.filter((file) => /(['"])(node:)?child_process\1/.test(read(file))).map(rel);
  assert.deepEqual(importers, ['server/nogg-client.js']);
  const spawners = SOURCE.filter((file) => /(?<![\w.$])(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(/.test(read(file))).map(rel);
  assert.deepEqual(spawners, ['server/nogg-client.js']);
});

test('Only three command words are started', async () => {
  const { COMMAND_WORDS, API_VERBS, TICKET_VERBS, PLANNER_VERBS } = await import('../server/nogg-client.js');
  assert.deepEqual([...COMMAND_WORDS], ['api', 'ticket', 'planner']);
  assert.ok(API_VERBS.includes('insights'));
  // TASK-CDB-003: one Bead's Work record is an allowed read verb.
  assert.ok(API_VERBS.includes('work-record'));
  // TASK-CAX-004: the plan reader is an allowed read verb.
  assert.ok(API_VERBS.includes('plan'));
  // TASK-CAX-005: the diff reader is an allowed read verb.
  assert.ok(API_VERBS.includes('diff'));
  // The planning chat (TASK-NCW-008): its read and its one turn; the chooser's read-only source
  // reader (TASK-NCW-010); nothing else.
  assert.deepEqual([...PLANNER_VERBS], ['capabilities', 'turn', 'source', 'web-search']);
  // Each console-board-actions task adds its own verbs; `link` is never among them.
  assert.deepEqual([...TICKET_VERBS], ['plan', 'release', 'create', 'move', 'order', 'accept', 'reject', 'rework', 'settings', 'roadmap', 'queue', 'answer', 'intervene', 'transfer', 'automation', 'chat-send', 'orchestrator-model', 'session-start', 'session-stop']);
  assert.ok(!TICKET_VERBS.includes('link'));
  // `roadmap` is a ticket verb only, never a command word of its own (`nogg roadmap conflict` stays a terminal act).
  assert.ok(!COMMAND_WORDS.includes('roadmap'));
  // Every spawn() names nogg with the checked command word, or systemctl for the service.
  const text = read(join(CONSOLE_DIR, 'server', 'nogg-client.js'));
  const spawns = [...text.matchAll(/\bspawn\(\s*([^,]+),\s*\[([^\]]*)\]/g)].map((m) => [m[1].trim(), m[2].trim()]);
  assert.deepEqual(spawns, [['nogg', 'word, verb, ...args'], ["'systemctl'", "'--user', ...args"]]);
  // Any other ticket verb is refused before a process starts (the nogg path does not exist).
  const { createNoggClient } = await import('../server/nogg-client.js');
  const client = createNoggClient({ root: '/nonexistent-console-root' });
  for (const verb of ['link', 'evidence', '', 'conflict', 'roadmap conflict']) {
    await assert.rejects(client.ticket(verb, ['SPEC-ab12']), { code: 'not_allowed' }, verb);
  }
});

// One exception (pi-planner-research Decision 1): the Pi search approvals listen on one private Unix
// socket in the state directory. That module may import only `createServer` from node:net, never
// connect anywhere, and no other module may import node:net.
const SOCKET_EXCEPTION = 'server/pi-search.js';
// And one outbound exception (console-agentic-ux Decision 10): the push sender may import only
// `request` from node:https; it calls only an allow-listed push service endpoint.
const PUSH_EXCEPTION = 'server/notifications/push.js';

test('no module opens another socket or worker', () => {
  for (const file of SOURCE) {
    const text = read(file);
    if (rel(file) === SOCKET_EXCEPTION) {
      assert.match(text, /^import \{ createServer \} from 'node:net';$/m, rel(file));
      assert.doesNotMatch(text, /(['"])(node:)?(dgram|tls|https?|worker_threads|cluster|vm)\1|\b(connect|createConnection)\s*\(|\.listen\(\s*\{|\.listen\(\s*\d/, rel(file));
      continue;
    }
    if (rel(file) === PUSH_EXCEPTION) {
      assert.match(text, /^import \{ request as httpsRequest \} from 'node:https';$/m, rel(file));
      assert.doesNotMatch(text, /(['"])(node:)?(net|dgram|tls|http|worker_threads|cluster|vm)\1|\b(connect|createConnection|createServer)\s*\(/, rel(file));
      continue;
    }
    assert.doesNotMatch(text, /(['"])(node:)?(net|dgram|tls|https|worker_threads|cluster|vm)\1/, rel(file));
  }
  assert.ok(SOURCE.some((file) => rel(file) === SOCKET_EXCEPTION), 'the exception names a real module');
  assert.ok(SOURCE.some((file) => rel(file) === PUSH_EXCEPTION), 'the push exception names a real module');
});

test('no module reads Nogging state, Beads or the herdr socket directly', () => {
  for (const file of SOURCE) {
    const text = read(file);
    for (const forbidden of ['.nogging/', '.beads/', 'herdr.sock', 'openspec/', '.nogging"', ".nogging'"]) {
      assert.ok(!text.includes(forbidden), `${rel(file)} names ${forbidden}`);
    }
  }
});

test('The sink scan passes', () => {
  const web = files(join(CONSOLE_DIR, 'web'), (f) => ['.js', '.html'].includes(extname(f)));
  assert.ok(web.length > 5, 'the scan sees the shell');
  const scanned = web.map((f) => relative(join(CONSOLE_DIR, 'web'), f));
  for (const name of ['board', 'roadmap', 'ticket', 'cockpit']) {
    assert.ok(scanned.includes(`views/${name}.js`), `the scan covers views/${name}.js`);
  }
  for (const name of ['ticket-format.js', 'ticket-read.js', 'cockpit-model.js', 'attention-feed.js', 'discoveries-model.js', 'discoveries-feed.js', 'views/cockpit-discoveries.js', 'release-model.js', 'release-feed.js', 'views/cockpit-release.js']) assert.ok(scanned.includes(name), `the scan covers ${name}`);
  const sinks = /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write(ln)?|eval\s*\(|new\s+Function\b|DOMParser|createContextualFragment|srcdoc)\b/;
  for (const file of web) assert.doesNotMatch(read(file), sinks, rel(file));
});

test('the shell holds no inline script, inline style or external reference', () => {
  const html = read(join(CONSOLE_DIR, 'web', 'index.html'));
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'inline script');
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, 'inline style or handler');
  // The SVG namespace is a name that is never fetched: dom.js names it once, and that one string is
  // the only exception to the scan for remote addresses.
  const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
  assert.equal(read(join(CONSOLE_DIR, 'web', 'dom.js')).split(SVG_NAMESPACE).length, 2, 'dom.js names the SVG namespace once');
  for (const file of files(join(CONSOLE_DIR, 'web'), (f) => ['.js', '.css', '.html'].includes(extname(f)))) {
    const source = rel(file) === join('web', 'dom.js') ? read(file).replace(SVG_NAMESPACE, '') : read(file);
    assert.doesNotMatch(source, /\b(https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}/i, rel(file));
  }
});

test('No library is loaded', async () => {
  // The Graph (console-flow-and-graph Decision 7) draws its own SVG: its files are the Console's own,
  // served from the shell, import only relative files, name no remote address and set no style.
  const html = read(join(CONSOLE_DIR, 'web', 'index.html'));
  for (const name of ['views/graph.js', 'graph-model.js', 'views/graph.css']) {
    assert.ok(html.includes(`"/${name}"`), `the shell serves ${name}`);
    const text = read(join(CONSOLE_DIR, 'web', name));
    assert.doesNotMatch(text, /\b(https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}/i, `${name} names a remote address`);
    if (name.endsWith('.js')) assert.doesNotMatch(text, /\.style\b|setAttribute\(\s*['"]style|[{,]\s*style\s*:/, `${name} sets a style`);
    for (const match of text.matchAll(/\bfrom\s+(['"])([^'"]+)\1/g)) assert.ok(match[2].startsWith('./') || match[2].startsWith('../'), `${name} imports ${match[2]}`);
  }
  // Every served asset is a file of console/web, and none is a graph or drawing library.
  const { loadAssets } = await import('../server/assets.js');
  const served = [...loadAssets(join(CONSOLE_DIR, 'web')).keys()];
  assert.ok(served.includes('/views/graph.js') && served.includes('/graph-model.js'));
  for (const url of served) {
    assert.doesNotMatch(url, /cytoscape|sigma|graphology|d3|three|vis-network|elk|dagre|\.min\.js$/i, url);
  }
});

test('index.html lists every script and stylesheet, and nothing else', () => {
  const html = read(join(CONSOLE_DIR, 'web', 'index.html'));
  const scripts = [...html.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  const styles = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  const web = join(CONSOLE_DIR, 'web');
  const onDisk = (ext) => files(web, (f) => extname(f) === ext).map((f) => `/${relative(web, f)}`).sort();
  // The service worker runs in its own context and is registered by offline.js, never loaded as a page script.
  assert.deepEqual([...scripts].sort(), onDisk('.js').filter((url) => url !== '/sw.js'));
  assert.ok(!scripts.includes('/sw.js'), 'the worker is not a page script');
  assert.deepEqual([...styles].sort(), onDisk('.css'));
  assert.equal(scripts.at(-1), '/app.js', 'the shell starts the router after every view registered');
  for (const ref of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    assert.ok(existsSync(join(web, ref[1])), `${ref[1]} exists`);
  }
});

test('the local fonts and logo are copies of the docs assets', () => {
  const docs = join(CONSOLE_DIR, '..', 'docs', 'assets');
  for (const name of readdirSync(join(docs, 'fonts'))) {
    assert.deepEqual(readFileSync(join(CONSOLE_DIR, 'web', 'fonts', name)), readFileSync(join(docs, 'fonts', name)), name);
  }
  for (const name of ['favicon.svg', 'nogging-mark.svg', 'nogging-mark-dark.svg']) {
    assert.deepEqual(readFileSync(join(CONSOLE_DIR, 'web', 'images', name)), readFileSync(join(docs, 'images', name)), name);
  }
});

test('every route has its own handler file, and unbuilt ones answer 501', async () => {
  const { ROUTES } = await import('../server/routes/index.js');
  assert.deepEqual(ROUTES.map((route) => route.name), ['login', 'sessions', 'events', 'session', 'chat', 'chat-unread', 'routing', 'loops', 'capabilities', 'csrf', 'actions', 'tickets', 'roadmap', 'attention', 'delivery', 'insights', 'discoveries', 'usage', 'graph', 'release', 'health', 'ticket', 'work-record', 'plan', 'diff', 'evidence', 'build', 'chat-send', 'session-control', 'chat-images', 'chat-image-read', 'chat-voice', 'orchestrator-model', 'notifications', 'planner', 'planner-interview', 'planner-artifacts', 'planner-transfer', 'pi-search', 'static']);
  for (const route of ROUTES) {
    assert.ok(existsSync(join(CONSOLE_DIR, 'server', 'routes', `${route.name}.js`)), route.name);
    assert.equal(typeof route.match, 'function');
    assert.ok(route.methods.every((m) => ['GET', 'HEAD', 'POST'].includes(m)), route.name);
  }
  const data = ROUTES.filter((route) => route.name !== 'static' && route.name !== 'login');
  assert.ok(data.every((route) => route.auth === true), 'every data route asks the session check');
});

test('the Console runs on the standard library alone', () => {
  const pkg = JSON.parse(read(join(CONSOLE_DIR, 'package.json')));
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.dependencies, undefined);
  // Every static `from '…'` (one line or many) and every dynamic import() names a node:
  // built-in or a relative file.
  for (const file of SOURCE) {
    const text = read(file);
    for (const match of text.matchAll(/\bfrom\s+(['"])([^'"]+)\1|\bimport\s*\(\s*(['"])([^'"]+)\3|^\s*import\s+(['"])([^'"]+)\5/gm)) {
      const name = match[2] ?? match[4] ?? match[6];
      assert.ok(name.startsWith('node:') || name.startsWith('.'), `${rel(file)} imports ${name}`);
    }
    assert.doesNotMatch(text, /\bimport\s*\(\s*[^'"\s]/, `${rel(file)} imports a computed name`);
    assert.doesNotMatch(text, /\brequire\s*\(/, `${rel(file)} uses require()`);
  }
});

// ---- the stylesheet scan (design Decision 9) ----------------------------------------------
// Only css/tokens.css holds a raw colour. A view stylesheet holds layout only: no raw font size,
// spacing, radius, shadow or letter spacing (a `var(--…)` is fine). While the pages move onto the
// shared components, this list names the stylesheets that have not moved yet and are not held to
// the layout-only rule. TASK-CSP-008 takes its entries off; the task that removes the
// last entry also removes this list and the check that reads it.
const NOT_YET_MOVED = Object.freeze([]);
const SHARED_CSS = Object.freeze(['css/tokens.css', 'css/components.css']);
const RAW_COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\s*\(/;
const RAW_LAYOUT_PROPERTY = /^(?:font-size|letter-spacing|margin(?:-[a-z]+)*|padding(?:-[a-z]+)*|gap|row-gap|column-gap|border(?:-[a-z]+)*-radius|box-shadow)$/;
const RAW_LENGTH = /(?<![\w.-])-?(?:\d+\.?\d*|\.\d+)(?:px|rem|em|pt|ch|ex)\b/;

/** A stylesheet as `[property, value]` declarations, comments and `@font-face` blocks removed. */
function declarations(css) {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@font-face\s*\{[^}]*\}/g, '');
  return [...bare.matchAll(/([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/g)].map((m) => [m[1], m[2].trim()]);
}

/** The raw values a view stylesheet may not hold, as `property: value` lines. */
function rawLayoutValues(css) {
  return declarations(css)
    .filter(([property, value]) => RAW_LAYOUT_PROPERTY.test(property) && RAW_LENGTH.test(value.replace(/var\([^)]*\)/g, '')))
    .map(([property, value]) => `${property}: ${value}`);
}

const STYLESHEETS = files(join(CONSOLE_DIR, 'web'), (f) => extname(f) === '.css').map((f) => relative(join(CONSOLE_DIR, 'web'), f));

test('The stylesheet scan passes', () => {
  assert.ok(STYLESHEETS.includes('css/tokens.css') && STYLESHEETS.includes('css/components.css'), 'the scan sees the shared stylesheets');
  for (const name of NOT_YET_MOVED) assert.ok(STYLESHEETS.includes(name), `${name} is on the not-yet-moved list and exists`);
  for (const name of ['css/base.css', 'views/agents.css', 'views/cockpit.css', 'views/board.css', 'views/roadmap.css', 'views/ticket.css', 'views/session.css', 'views/settings.css', 'views/graph.css']) assert.ok(!NOT_YET_MOVED.includes(name), `${name} has moved`);
  for (const name of STYLESHEETS) {
    const css = read(join(CONSOLE_DIR, 'web', name)).replace(/\/\*[\s\S]*?\*\//g, '');
    if (name === 'css/tokens.css') {
      assert.match(css, RAW_COLOUR, 'the tokens file holds the raw colours');
      continue;
    }
    assert.doesNotMatch(css, RAW_COLOUR, `${name} holds a raw colour`);
    if (SHARED_CSS.includes(name) || NOT_YET_MOVED.includes(name)) continue;
    assert.deepEqual(rawLayoutValues(css), [], `${name} holds layout only`);
  }
});

test('The stylesheet scan finds a raw value', () => {
  assert.deepEqual(rawLayoutValues('.a { padding: 12px var(--space-2); font-size: 1.2rem; border-radius: 8px; gap: var(--space-1); margin: 0 auto; }'),
    ['padding: 12px var(--space-2)', 'font-size: 1.2rem', 'border-radius: 8px']);
  assert.deepEqual(rawLayoutValues('.a { padding: 0 var(--space-3); gap: var(--space-2); width: 40rem; min-width: 7em; }'), []);
  assert.match('.a { color: #fff; }', RAW_COLOUR);
  assert.match('.a { background: rgba(0, 0, 0, 0.5); }', RAW_COLOUR);
});

test('The Console refuses an inline style and every shared component keeps to dom.js', () => {
  for (const file of SOURCE.filter((f) => f.includes(`${join('web', 'components.js')}`) || f.includes(join('views', 'design.js')))) {
    assert.doesNotMatch(read(file), /\bstyle\b\s*[:=]|\.style\b|setAttribute\(\s*['"]style/, `${rel(file)} sets no style`);
  }
  const text = read(join(CONSOLE_DIR, 'web', 'dom.js'));
  assert.match(text, /name === 'style'/, 'the DOM helper refuses a style attribute');
});
