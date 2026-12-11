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

test('Only two command words are started', async () => {
  const { COMMAND_WORDS, TICKET_VERBS } = await import('../server/nogg-client.js');
  assert.deepEqual([...COMMAND_WORDS], ['api', 'ticket']);
  // Each console-board-actions task adds its own verbs; `link` is never among them.
  assert.deepEqual([...TICKET_VERBS], ['plan', 'release', 'create', 'move', 'order', 'accept', 'reject', 'rework']);
  assert.ok(!TICKET_VERBS.includes('link'));
  // Every spawn() names nogg with the checked command word, or systemctl for the service.
  const text = read(join(CONSOLE_DIR, 'server', 'nogg-client.js'));
  const spawns = [...text.matchAll(/\bspawn\(\s*([^,]+),\s*\[([^\]]*)\]/g)].map((m) => [m[1].trim(), m[2].trim()]);
  assert.deepEqual(spawns, [['nogg', 'word, verb, ...args'], ["'systemctl'", "'--user', ...args"]]);
  // Any other ticket verb is refused before a process starts (the nogg path does not exist).
  const { createNoggClient } = await import('../server/nogg-client.js');
  const client = createNoggClient({ root: '/nonexistent-console-root' });
  for (const verb of ['link', 'evidence', '']) {
    await assert.rejects(client.ticket(verb, ['SPEC-ab12']), { code: 'not_allowed' }, verb);
  }
});

test('no module opens another socket or worker', () => {
  for (const file of SOURCE) {
    assert.doesNotMatch(read(file), /(['"])(node:)?(net|dgram|tls|https|worker_threads|cluster|vm)\1/, rel(file));
  }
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
  for (const name of ['board', 'roadmap', 'ticket']) {
    assert.ok(scanned.includes(`views/${name}.js`), `the scan covers views/${name}.js`);
  }
  for (const name of ['ticket-format.js', 'ticket-read.js']) assert.ok(scanned.includes(name), `the scan covers ${name}`);
  const sinks = /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write(ln)?|eval\s*\(|new\s+Function\b|DOMParser|createContextualFragment|srcdoc)\b/;
  for (const file of web) assert.doesNotMatch(read(file), sinks, rel(file));
});

test('the shell holds no inline script, inline style or external reference', () => {
  const html = read(join(CONSOLE_DIR, 'web', 'index.html'));
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, 'inline script');
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, 'inline style or handler');
  for (const file of files(join(CONSOLE_DIR, 'web'), (f) => ['.js', '.css', '.html'].includes(extname(f)))) {
    assert.doesNotMatch(read(file), /\b(https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}/i, rel(file));
  }
});

test('index.html lists every script and stylesheet, and nothing else', () => {
  const html = read(join(CONSOLE_DIR, 'web', 'index.html'));
  const scripts = [...html.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  const styles = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  const web = join(CONSOLE_DIR, 'web');
  const onDisk = (ext) => files(web, (f) => extname(f) === ext).map((f) => `/${relative(web, f)}`).sort();
  assert.deepEqual([...scripts].sort(), onDisk('.js'));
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
  assert.deepEqual(ROUTES.map((route) => route.name), ['login', 'sessions', 'events', 'session', 'routing', 'csrf', 'actions', 'tickets', 'roadmap', 'ticket', 'evidence', 'static']);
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
