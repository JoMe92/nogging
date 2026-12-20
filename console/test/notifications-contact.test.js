// Medium test of the hand-over of `console.notifications_contact` (architecture-improvements-16
// Decision 3): the real entry point (`serve`) on 127.0.0.1 port 0 against a stub `scripts/nogg`
// whose `version` answer names a contact, a logged-in and enrolled device subscribed to a push
// service, and one new waiting row. The push authorisation the Console sends must be signed with
// the contact as its `sub`, or with the project URL when the answer names none. `https.request`
// is replaced by a recorder, so nothing leaves the host; the notifier's minute timer and the clock
// are mocked, so nothing sleeps.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../bin/nogg-console.js';
import { VAPID_SUBJECT } from '../server/notifications/push.js';
import { READ_MS } from '../server/notifications/notifier.js';
import { makeRoot, send } from './helpers/root.js';

const OPERATOR = { supervised: false, class: 'operator', operator_terminal: { ok: true, reason: 'login terminal' } };
const FCM = 'https://fcm.googleapis.com/fcm/send/device-one';
const ROW = { kind: 'bead-blocked', ref: 'SPEC-a', group: 'decision', level: 'act', title: 't' };
const LINK = /^Log in once, within 10 minutes: http:\/\/127\.0\.0\.1:(\d+)\/#login=([A-Za-z0-9_-]{43})$/;
const LISTENING = /^Nogging Console listening on http:\/\/127\.0\.0\.1:(\d+)\/$/;
const N = '/api/v1/planner/owner/notifications';

const envelope = (data) => ({ stdout: JSON.stringify({ api_version: 1, generated_at: '2026-12-16T12:00:00Z', data }) });

/** A root whose stub nogg names `contact` in its version answer and scripts the attention items. */
function rootWith(contact) {
  const made = makeRoot({});
  const stateDir = join(made.root, 'state', 'console');
  const script = (items) => writeFileSync(join(made.root, 'stub.json'), JSON.stringify({
    version: envelope({ supported: [1], console_state_dir: stateDir, notifications: true, notifications_contact: contact }),
    caller: envelope(OPERATOR),
    attention: envelope({ items }),
  }));
  script([]);
  return { ...made, stateDir, script };
}

function io(root) {
  const out = [];
  const waiters = [];
  return {
    root, isTTY: true, now: () => Date.now(), signals: new EventEmitter(),
    out: (line) => {
      out.push(line);
      for (const waiter of [...waiters]) {
        const found = waiter.pattern.exec(line);
        if (found) { waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(found); }
      }
    },
    err: () => {},
    waitFor(pattern) {
      const done = out.map((line) => pattern.exec(line)).find(Boolean);
      if (done) return Promise.resolve(done);
      return new Promise((resolve) => waiters.push({ pattern, resolve }));
    },
  };
}

/** Resolve once `check()` is true, letting real I/O (child processes, sockets) run in between. */
async function until(check, what) {
  for (let i = 0; i < 500; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`timed out waiting for ${what}`);
}

const cookieOf = (answer) => answer.headers['set-cookie'][0].split(';', 1)[0];

async function signedSubject(contact) {
  const made = rootWith(contact);
  const pushes = [];
  const realRequest = https.request;
  https.request = (url, options, onAnswer) => {
    pushes.push({ url: String(url), headers: options.headers });
    const req = new EventEmitter();
    req.end = () => setImmediate(() => onAnswer({ statusCode: 201, resume() {} }));
    req.destroy = () => {};
    return req;
  };
  syncBuiltinESMExports();
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
  const run = io(made.root);
  const finished = main(['serve', '--port', '0'], run);
  try {
    const port = Number((await run.waitFor(LISTENING))[1]);
    const [, , code] = await run.waitFor(LINK);
    const host = `127.0.0.1:${port}`;
    const origin = `http://${host}`;
    const post = (path, body, cookie, csrf) => {
      const text = JSON.stringify(body);
      return send({ port, method: 'POST', path, body: text, headers: {
        host, origin, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text),
        ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-nogg-csrf': csrf } : {}),
      } });
    };
    const login = await post('/api/v1/login', { code });
    assert.equal(login.status, 200, login.body);
    const session = cookieOf(login);
    const csrf = JSON.parse((await send({ port, path: '/api/v1/csrf', headers: { host, cookie: session } })).body).token;
    const enrol = await post('/api/v1/planner/owner/enrol', {}, session, csrf);
    assert.equal(enrol.status, 201, enrol.body);
    const cookies = `${session}; ${cookieOf(enrol)}`;
    const subscribed = await post(`${N}/subscribe`, { endpoint: FCM, kind: 'all' }, cookies, csrf);
    assert.equal(subscribed.status, 200, subscribed.body);

    // Each attention read is a stub call; the attention refresher answers with its last read and
    // starts the next one, so a new row reaches the notifier one minute after the read that saw it.
    const reads = () => made.calls().filter((line) => line === 'api attention').length;
    mock.timers.tick(READ_MS); // the first read only learns what already waits
    await until(() => reads() >= 1, 'the first attention read');
    // The stub logs its call before it reads stub.json, so a logged read may not have read its
    // answer yet: scripting the row now could let the baseline read see it, and a row in the
    // baseline is never new. A look at the attention list waits for that first read to finish.
    const first = await send({ port, path: '/api/v1/attention', headers: { host, cookie: cookies } });
    assert.equal(first.status, 200, first.body);
    assert.deepEqual(JSON.parse(first.body).data.items, [], 'the baseline read saw no row');
    made.script([ROW]);
    for (let minute = 0; minute < 3 && pushes.length === 0; minute += 1) {
      const before = reads();
      mock.timers.tick(READ_MS);
      await until(() => reads() > before || pushes.length > 0, 'the next attention read');
      await until(() => pushes.length > 0 || minute < 2, 'the push');
    }
    assert.equal(pushes.length, 1, 'one push for the one new row');
    assert.equal(pushes[0].url, FCM);
    const jwt = /^vapid t=([^,]+), k=/.exec(pushes[0].headers.Authorization)[1];
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')).sub;
  } finally {
    run.signals.emit('SIGTERM');
    assert.equal(await finished, 0);
    mock.timers.reset();
    https.request = realRequest;
    syncBuiltinESMExports();
    made.remove();
  }
}

test('the Console signs its push authorisation with the contact `nogg api version` names, else the project URL', async () => {
  assert.equal(await signedSubject('mailto:ops@example.org'), 'mailto:ops@example.org');
  assert.equal(await signedSubject(null), VAPID_SUBJECT);
  assert.equal(VAPID_SUBJECT, 'https://github.com/JoMe92/nogging');
});

test('a refused contact in the version answer is signed as the project URL (architecture-improvements-17 Decision 3)', async () => {
  assert.equal(await signedSubject('mailto:a,b@example.org'), VAPID_SUBJECT);
  assert.equal(await signedSubject('https://\\evil'), VAPID_SUBJECT);
  assert.equal(await signedSubject('mailto:push+console@example.org'), 'mailto:push+console@example.org');
});
