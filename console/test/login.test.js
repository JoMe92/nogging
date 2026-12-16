// Medium tests of the login: the real entry point (`serve` and `login`) on 127.0.0.1 port 0
// against a stub `scripts/nogg` whose `version` names a temporary state directory and whose
// `caller` answer is scripted; the clock is injected, nothing sleeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../bin/nogg-console.js';
import { createAuth, cookieName } from '../server/auth.js';
import { createLoginCode } from '../server/login-codes.js';
import { rotateSecret } from '../server/secret.js';
import { writeRecord } from '../server/service.js';
import { makeRoot, send } from './helpers/root.js';
import { openStream } from './helpers/sse.js';

const T0 = Date.UTC(2026, 11, 8, 12, 0, 0);
const DATA_PATHS = ['/api/v1/sessions', '/api/v1/events', '/api/v1/routing', '/api/v1/sessions/a', '/api/v1/sessions/a/output'];
const OPERATOR = { supervised: false, class: 'operator', operator_terminal: { ok: true, reason: 'login terminal' } };
const SUPERVISED = { supervised: true, class: 'session', name: 'sf-lead-spec-x-1', role: 'lead', operator_terminal: { ok: false, reason: 'inside a supervised session' } };
const NOT_A_TERMINAL = { supervised: false, class: 'unknown', operator_terminal: { ok: false, reason: 'not a login terminal' } };

/** A root whose stub nogg reports `caller` and a state directory inside the root. */
function rootWith(caller) {
  const made = makeRoot({});
  const stateDir = join(made.root, 'state', 'console');
  const envelope = (data) => ({ stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z', data }) });
  const script = (who) => writeFileSync(join(made.root, 'stub.json'), JSON.stringify({
    version: envelope({ supported: [1], console_state_dir: stateDir }),
    caller: envelope(who),
  }));
  script(caller);
  const codes = () => (existsSync(join(stateDir, 'login-codes')) ? readdirSync(join(stateDir, 'login-codes')) : []);
  return { ...made, stateDir, codes, script };
}

/** Output collected from one `main` run; `waitFor` resolves on the first matching line. */
function io(root, { isTTY = true, now = () => T0 } = {}) {
  const out = [];
  const err = [];
  const waiters = [];
  return {
    root, isTTY, now,
    signals: new EventEmitter(),
    out: (line) => {
      out.push(line);
      for (const waiter of [...waiters]) {
        const found = waiter.pattern.exec(line);
        if (found) {
          waiters.splice(waiters.indexOf(waiter), 1);
          waiter.resolve(found);
        }
      }
    },
    err: (line) => err.push(line),
    lines: { out, err },
    waitFor(pattern) {
      const done = out.map((line) => pattern.exec(line)).find(Boolean);
      if (done) return Promise.resolve(done);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no line matched ${pattern}: ${out.join(' | ')}`)), 5000);
        waiters.push({ pattern, resolve: (found) => { clearTimeout(timer); resolve(found); } });
      });
    },
  };
}

const LINK = /^Log in once, within 10 minutes: http:\/\/127\.0\.0\.1:(\d+)\/#login=([A-Za-z0-9_-]{43})$/;
const LISTENING = /^Nogging Console listening on http:\/\/127\.0\.0\.1:(\d+)\/$/;

/** Start `serve` and return its port, the first link's code, and a stop function. */
async function serve(made, options = {}) {
  const run = io(made.root, options);
  const finished = main(['serve', '--port', '0'], run);
  const port = Number((await run.waitFor(LISTENING))[1]);
  return {
    run, port, host: `127.0.0.1:${port}`,
    async stop() {
      run.signals.emit('SIGTERM');
      assert.equal(await finished, 0);
    },
  };
}

/** `nogg console login` for the server on `port`; resolves with the status and the code. */
async function login(made, port, { argv = [], ...options } = {}) {
  const run = io(made.root, options);
  const status = await main(['login', '--port', String(port), ...argv], run);
  const found = run.lines.out.map((line) => LINK.exec(line)).find(Boolean);
  return { status, code: found?.[2] ?? null, run };
}

function postLogin(server, code, headers = {}) {
  const body = JSON.stringify({ code });
  const all = {
    host: server.host, origin: `http://${server.host}`, 'content-type': 'application/json',
    'content-length': Buffer.byteLength(body), ...headers,
  };
  // A header given as undefined is left out.
  const sent = Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
  return send({ port: server.port, method: 'POST', path: '/api/v1/login', body, headers: sent });
}

function cookieOf(answer) {
  const set = answer.headers['set-cookie'];
  assert.ok(Array.isArray(set) && set.length === 1, 'one Set-Cookie');
  return set[0].split(';', 1)[0];
}

const get = (server, path, cookie) =>
  send({ port: server.port, path, headers: { host: server.host, ...(cookie ? { cookie } : {}) } });

test('serve prints a first link on an operator terminal, and the link logs in', async () => {
  const made = rootWith(OPERATOR);
  const server = await serve(made);
  try {
    const [, port, code] = await server.run.waitFor(LINK);
    assert.equal(Number(port), server.port);
    // `serve` also starts its one watcher (TASK-CON-005); the login itself calls version and caller.
    assert.deepEqual(made.calls().filter((line) => line !== 'api watch'), ['api version', 'api caller']);
    const answer = await postLogin(server, code);
    assert.equal(answer.status, 200);
    assert.deepEqual(JSON.parse(answer.body), { ok: true });
    const setCookie = answer.headers['set-cookie'][0];
    assert.match(setCookie, new RegExp(`^${cookieName(server.port)}=\\d+\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}; `));
    assert.match(setCookie, /; HttpOnly/);
    assert.match(setCookie, /; SameSite=Strict/);
    assert.match(setCookie, /; Path=\//);
    assert.match(setCookie, /; Max-Age=2592000/);
    assert.equal(answer.headers['cache-control'], 'no-store');
  } finally {
    await server.stop();
    made.remove();
  }
});

test('login uses the verified HTTPS hostname when Tailscale Serve is configured', async () => {
  const made = rootWith(OPERATOR);
  try {
    writeRecord(made.stateDir, {
      schema: 1, bind: '127.0.0.1', port: 7480, unit: 'nogg-console-test.service', at: 'x',
      serveHost: 'console.tailnet.ts.net',
    });
    const result = await login(made, 7480);
    assert.equal(result.status, 0, result.run.lines.err.join('\n'));
    assert.match(result.run.lines.out.join('\n'), /^Log in once, within 10 minutes: https:\/\/console\.tailnet\.ts\.net:8443\/#login=/);
    assert.doesNotMatch(result.run.lines.out.join('\n'), /http:\/\/127\.0\.0\.1/);
  } finally {
    made.remove();
  }
});

test('No cookie, no data, with the real session check', async () => {
  const made = rootWith(OPERATOR);
  const server = await serve(made);
  try {
    const [, , code] = await server.run.waitFor(LINK);
    const cookie = cookieOf(await postLogin(server, code));
    const value = cookie.split('=')[1];
    for (const path of DATA_PATHS) {
      for (const sent of [undefined, `${cookieName(server.port + 1)}=${value}`, `${cookieName(server.port)}=forged`]) {
        const answer = await get(server, path, sent);
        assert.equal(answer.status, 401, `${path} ${sent}`);
        assert.deepEqual(Object.keys(JSON.parse(answer.body)), ['error']);
      }
      // With the session cookie the request passes the check. The event stream never ends
      // by itself, so it is read up to its first byte and closed.
      if (path === '/api/v1/events') {
        const stream = await openStream({ port: server.port, headers: { host: server.host, cookie } });
        assert.equal(stream.status, 200);
        stream.close();
      } else {
        assert.notEqual((await get(server, path, cookie)).status, 401, path);
      }
    }
  } finally {
    await server.stop();
    made.remove();
  }
});

test('A code works once', async () => {
  const made = rootWith(OPERATOR);
  const server = await serve(made);
  try {
    const { status, code } = await login(made, server.port);
    assert.equal(status, 0);
    assert.ok(code);
    assert.equal((await postLogin(server, code)).status, 200);
    const again = await postLogin(server, code);
    assert.equal(again.status, 401);
    assert.equal(again.headers['set-cookie'], undefined);
    assert.equal(JSON.parse(again.body).error.code, 'bad_code');
  } finally {
    await server.stop();
    made.remove();
  }
});

test('An expired code is refused', async () => {
  const made = rootWith(OPERATOR);
  let now = T0;
  const clock = () => now;
  const server = await serve(made, { now: clock });
  try {
    const { code } = await login(made, server.port, { now: clock });
    now = T0 + 11 * 60 * 1000;
    const answer = await postLogin(server, code);
    assert.equal(answer.status, 401);
    assert.equal(answer.headers['set-cookie'], undefined);
  } finally {
    await server.stop();
    made.remove();
  }
});

test('A supervised session gets no link', async () => {
  const made = rootWith(SUPERVISED);
  try {
    for (const argv of [[], ['--rotate']]) {
      const { status, code, run } = await login(made, 7480, { argv });
      assert.equal(status, 1);
      assert.equal(code, null);
      assert.doesNotMatch(run.lines.out.join('\n'), /#login=/);
      assert.match(run.lines.err.join('\n'), /the caller class is session \(sf-lead-spec-x-1\)/);
    }
    assert.deepEqual(made.codes(), [], 'no code is created');
    assert.equal(existsSync(join(made.stateDir, 'secret')), false, 'nothing is rotated');
  } finally {
    made.remove();
  }
});

test('a terminal the operator-terminal test refuses gets no link', async () => {
  const made = rootWith(NOT_A_TERMINAL);
  try {
    const { status, code, run } = await login(made, 7480);
    assert.equal(status, 1);
    assert.equal(code, null);
    assert.match(run.lines.err.join('\n'), /the caller class is unknown \(not a login terminal\)/);
    assert.deepEqual(made.codes(), []);
    // serve still starts, prints no link and creates no code.
    const server = await serve(made);
    try {
      await server.run.waitFor(/^No login link here/);
      assert.doesNotMatch(server.run.lines.out.join('\n'), /#login=/);
      assert.deepEqual(made.codes(), []);
    } finally {
      await server.stop();
    }
  } finally {
    made.remove();
  }
});

test('the link never appears when standard output is not a terminal', async () => {
  const made = rootWith(OPERATOR);
  try {
    const { status, code, run } = await login(made, 7480, { isTTY: false });
    assert.equal(status, 1);
    assert.equal(code, null);
    assert.match(run.lines.err.join('\n'), /only to a terminal/);
    assert.deepEqual(made.codes(), [], 'no code is created for the operator class without a terminal');
    const server = await serve(made, { isTTY: false });
    try {
      await server.run.waitFor(/^Log in with a link from `nogg console login`/);
      assert.doesNotMatch(server.run.lines.out.join('\n'), /#login=/);
      assert.deepEqual(made.codes(), []);
    } finally {
      await server.stop();
    }
  } finally {
    made.remove();
  }
});

test('login hides secret failures while logging operator diagnostics', async () => {
  const made = rootWith(OPERATOR);
  const server = await serve(made);
  try {
    const [, , code] = await server.run.waitFor(LINK);
    const path = join(made.stateDir, 'secret');
    for (const damage of [() => chmodSync(path, 0o644), () => unlinkSync(path)]) {
      damage();
      const answer = await postLogin(server, code);
      assert.equal(answer.status, 503);
      assert.deepEqual(JSON.parse(answer.body), { error: { code: 'login_unavailable', message: 'login is temporarily unavailable' } });
      assert.equal(answer.headers['set-cookie'], undefined);
      assert.equal(made.codes().length, 1);
    }
    assert.equal(server.run.lines.err.length, 2);
    assert.ok(server.run.lines.err.every((line) => line.includes(path) && /missing or unsafe/.test(line)));
  } finally {
    await server.stop();
    made.remove();
  }
});

test('Rotation logs everyone out', async () => {
  const made = rootWith(OPERATOR);
  const server = await serve(made);
  try {
    const [, , first] = await server.run.waitFor(LINK);
    const cookie = cookieOf(await postLogin(server, first));
    assert.notEqual((await get(server, '/api/v1/sessions', cookie)).status, 401);
    const rotated = await login(made, server.port, { argv: ['--rotate'] });
    assert.equal(rotated.status, 0);
    assert.match(rotated.run.lines.out[0], /secret is rotated/);
    for (const path of DATA_PATHS) assert.equal((await get(server, path, cookie)).status, 401, path);
    // The fresh link printed with the rotation logs in under the new secret.
    const fresh = cookieOf(await postLogin(server, rotated.code));
    assert.notEqual((await get(server, '/api/v1/sessions', fresh)).status, 401);
  } finally {
    await server.stop();
    made.remove();
  }
});

test('an open stream re-checking on its heartbeat is refused after a rotation', () => {
  const made = rootWith(OPERATOR);
  try {
    const auth = createAuth({ stateDir: made.stateDir, now: () => T0 });
    const socket = { localPort: 7480, remoteAddress: '127.0.0.1' };
    const issued = auth.login(createLoginCode(made.stateDir, { now: () => T0 }).code, { socket });
    assert.equal(issued.ok, true);
    const req = { socket, headers: { cookie: issued.setCookie.split(';', 1)[0] } };
    assert.equal(auth.check(req).ok, true, 'the stream opens');
    assert.equal(auth.check(req).ok, true, 'a heartbeat passes');
    rotateSecret(made.stateDir);
    assert.equal(auth.check(req).ok, false, 'the next heartbeat ends the stream');
  } finally {
    made.remove();
  }
});

test('A cross-site login is refused', async () => {
  const made = rootWith(OPERATOR);
  const server = await serve(made);
  try {
    const [, , code] = await server.run.waitFor(LINK);
    for (const origin of ['https://evil.example', `http://localhost:${server.port}`, 'null']) {
      const answer = await postLogin(server, code, { origin });
      assert.equal(answer.status, 403, origin);
      assert.equal(answer.headers['set-cookie'], undefined, origin);
    }
    const noOrigin = await postLogin(server, code, { origin: undefined });
    assert.equal(noOrigin.status, 403);
    assert.equal(noOrigin.headers['set-cookie'], undefined);
    assert.equal(made.codes().length, 1, 'a refused attempt does not consume the code');
  } finally {
    await server.stop();
    made.remove();
  }
});

test('failed logins are limited: after five, even a good code waits', async () => {
  const made = rootWith(OPERATOR);
  const server = await serve(made);
  try {
    const [, , code] = await server.run.waitFor(LINK);
    for (let i = 0; i < 5; i += 1) assert.equal((await postLogin(server, 'x'.repeat(43))).status, 401);
    const limited = await postLogin(server, code);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['retry-after'], '60');
    assert.equal(limited.headers['set-cookie'], undefined);
    assert.equal(made.codes().length, 1, 'the good code is not consumed');
  } finally {
    await server.stop();
    made.remove();
  }
});

test('a login body that is not {"code": "<string>"} is a 400', async () => {
  const made = rootWith(OPERATOR);
  const server = await serve(made);
  try {
    for (const body of ['', 'not json', '[]', '{"code": 5}', '{}']) {
      const answer = await send({
        port: server.port, method: 'POST', path: '/api/v1/login', body,
        headers: { host: server.host, origin: `http://${server.host}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      });
      assert.equal(answer.status, 400, body);
    }
  } finally {
    await server.stop();
    made.remove();
  }
});

// ---- the login screen itself (TASK-NCW-001): the view renders each outcome from the same tokens ----

/** Render the login view against a stubbed window and fetch; `answer` is the HTTP status or 'down'. */
async function renderLogin(hash, answer, sessionStorage = undefined) {
  const { FakeNode } = await import('./helpers/fake-dom.js');
  const replaced = [];
  globalThis.window = {
    location: { hash, pathname: '/', search: '' },
    history: { replaceState: (...args) => replaced.push(args) },
    navigator: {},
    sessionStorage,
  };
  globalThis.fetch = async () => {
    if (answer === 'down') throw new Error('refused');
    return { status: answer };
  };
  const { getView } = await import('../web/router.js');
  await import('../web/login.js');
  const container = new FakeNode('main');
  getView('login').render(container, {});
  await new Promise((resolve) => setImmediate(resolve));
  return { container, replaced };
}

const CODE43 = `${'A'.repeat(21)}-_${'b'.repeat(20)}`;

test('the login screen: no link shows the steps and a copy button, no request is made', async () => {
  const { findAll, hasClass, textOf } = await import('./helpers/fake-dom.js');
  const { container } = await renderLogin('#/login', 200);
  assert.ok(findAll(container, (n) => hasClass(n, 'ds-auth-card')).length === 1);
  assert.match(textOf(container), /Bei der Console anmelden/);
  assert.match(textOf(container), /nogg console login/);
  const copy = findAll(container, (n) => n.tag === 'button');
  assert.equal(copy.length, 1);
  assert.ok(hasClass(copy[0], 'ds-btn-secondary'));
});

test('the login screen: a good link opens the Cockpit and the code leaves the address first', async () => {
  const { container, replaced } = await renderLogin(`#login=${'C'.repeat(21)}-_${'d'.repeat(20)}`, 200);
  assert.equal(replaced.length, 1, 'the code is removed from the address');
  assert.equal(globalThis.window.location.hash, '#/');
  assert.ok(container.children.length >= 1);
});

test('the login screen: a refusal says what happened, why and what to do, in the right role', async () => {
  const { findAll, hasClass, textOf } = await import('./helpers/fake-dom.js');
  for (const [answer, kind, title] of [[401, 'danger', /funktioniert nicht/], [429, 'warning', /Zu viele/], ['down', 'danger', /hat nicht geantwortet/]]) {
    const code = `${String(answer).padEnd(21, 'x')}-_${'e'.repeat(20)}`;
    const { container } = await renderLogin(`#login=${code}`, answer);
    const message = findAll(container, (n) => hasClass(n, 'ds-actionable'));
    assert.equal(message.length, 1, `${answer}: one message`);
    assert.ok(hasClass(message[0], `ds-notice-${kind}`), `${answer}: ${kind}`);
    assert.match(textOf(findAll(message[0], (n) => hasClass(n, 'ds-notice-title'))[0]), title);
    assert.ok(findAll(message[0], (n) => hasClass(n, 'ds-actionable-why')).length === 1);
    assert.match(textOf(findAll(message[0], (n) => hasClass(n, 'ds-actionable-next'))[0]), /nogg console login/);
    assert.equal(message[0].getAttribute('role'), 'alert');
  }
});

test('the login screen: the copy button says whether it copied', async () => {
  const { findAll, hasClass, textOf } = await import('./helpers/fake-dom.js');
  const { container } = await renderLogin('#/login', 200);
  const [copy] = findAll(container, (n) => n.tag === 'button');
  const status = findAll(container, (n) => n.tag === 'p' && n.getAttribute('role') === 'status')[0];
  globalThis.window.navigator = { clipboard: { writeText: async (text) => assert.equal(text, 'nogg console login') } };
  await copy.listeners.click[0]();
  assert.match(textOf(status), /Kopiert/);
  globalThis.window.navigator = { clipboard: { writeText: async () => { throw new Error('denied'); } } };
  await copy.listeners.click[0]();
  assert.match(textOf(status), /Kopieren hat nicht geklappt/);
  assert.ok(!hasClass(status, 'ds-problem'));
});

test('TASK-CCU-009: after login the Console returns to the Chat route an ended login interrupted', async () => {
  const values = new Map([['nogging-console-return:v1', '#/chat/nogg-orchestrator-claude']]);
  const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
  await renderLogin(`#login=${'R'.repeat(21)}-_${'s'.repeat(20)}`, 200, storage);
  assert.equal(globalThis.window.location.hash, '#/chat/nogg-orchestrator-claude');
  assert.equal(values.size, 0, 'the return route is used once');
  values.set('nogging-console-return:v1', '#/settings');
  await renderLogin(`#login=${'T'.repeat(21)}-_${'u'.repeat(20)}`, 200, storage);
  assert.equal(globalThis.window.location.hash, '#/', 'a non-Chat value is never followed');
  values.set('nogging-console-return:v1', '#/chat/nogg-orchestrator-claude');
  await renderLogin(`#login=${'V'.repeat(21)}-_${'w'.repeat(20)}`, 401, storage);
  assert.notEqual(globalThis.window.location.hash, '#/chat/nogg-orchestrator-claude', 'a refused login goes nowhere');
});
