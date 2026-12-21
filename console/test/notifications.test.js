// TASK-CAX-008: opt-in push notifications with an empty payload. Small: the endpoint allow-list,
// the notifier's once-per-row and once-per-five-minutes rule, the push request and the counts-only
// summary. Medium: the routes on a real server on 127.0.0.1 port 0 with a fixed login, the real
// CSRF check and a stub push service in place of the outbound HTTPS request; nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { CATALOGS, message } from '../web/messages.js';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createPublicKey, verify } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsoleServer } from '../server/server.js';
import { csrfToken } from '../server/csrf.js';
import plannerRoute from '../server/routes/planner.js';
import notificationsRoute, { notifierFor, readsOf, vapidFor } from '../server/routes/notifications.js';
import { allowedEndpoint, loadVapid, pushHeaders, sendPush, validContact } from '../server/notifications/push.js';
import { DEVICE_GAP_MS, READ_MS, createNotifier, orchestratorPosition, rowsOf, summaryOf } from '../server/notifications/notifier.js';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const FCM = 'https://fcm.googleapis.com/fcm/send/device-one';
const MOZ = 'https://updates.push.services.mozilla.com/wpush/v2/device-two';
const SECRET = Buffer.alloc(32, 7);
const cleanups = [];
after(() => {
  for (const fn of cleanups.splice(0)) fn();
});

function project() {
  const root = mkdtempSync(join(tmpdir(), 'nogg-notify-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const stateDir = join(root, '.nogging', 'state', 'console');
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  return { root, stateDir };
}

// An attention item that makes one waiting row of its own: level `act` asks the owner to act.
const row = (ref, level = 'act', group = 'decision') => ({ kind: 'bead-blocked', ref, group, level, title: `secret title ${ref}` });
/** An attention item about a Bead; repeated records of one Bead make one row. */
const beadItem = (bead, kind, extra = {}) => ({ kind, ref: extra.ref ?? `${kind}-${bead}`, group: 'decision', level: 'act', title: `secret ${bead}`, affected: [{ label: bead }], ...extra });

/** A stub of node:https request: records each call and answers with `status`. */
function stubPushService(status = 201) {
  const calls = [];
  const request = (url, options, onResponse) => {
    const req = new EventEmitter();
    const chunks = [];
    req.write = (chunk) => chunks.push(Buffer.from(chunk));
    req.destroy = () => {};
    req.end = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      calls.push({ url, options, body: Buffer.concat(chunks) });
      queueMicrotask(() => onResponse({ statusCode: typeof status === 'function' ? status(url) : status, resume() {} }));
    };
    return req;
  };
  return { request, calls };
}

// --- small ----------------------------------------------------------------------------------------

test('a subscription to a foreign or plain-http endpoint is refused', () => {
  for (const good of [FCM, MOZ, 'https://web.push.apple.com/QGx', 'https://wns2-db5p.notify.windows.com/w/?token=a']) {
    assert.ok(allowedEndpoint(good), good);
  }
  for (const bad of [
    'http://fcm.googleapis.com/fcm/send/x', 'https://evil.example/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.example/x',
    'https://push.apple.com/x', 'https://evil-push.apple.com.example/x', 'https://fcm.googleapis.com:8443/x',
    'https://user:pw@fcm.googleapis.com/x', 'https://100.64.0.1/x', 'https://localhost/x', 'ftp://fcm.googleapis.com/x', '', null, 42,
    `https://fcm.googleapis.com/${'a'.repeat(2000)}`,
  ]) {
    assert.equal(allowedEndpoint(bad), null, String(bad).slice(0, 60));
  }
});

test('a new waiting row notifies once and five rows in two minutes notify once per device', async () => {
  let now = NOW;
  let items = [row('SPEC-a')];
  const sent = [];
  const subs = [{ owner: 'o', device: 'd1', endpoint: FCM, kind: 'needs_you' }, { owner: 'o', device: 'd2', endpoint: MOZ, kind: 'all' }];
  let reads = 0;
  const notifier = createNotifier({
    now: () => now, list: () => subs, drop: () => {},
    read: async () => { reads += 1; return { attention: { items } }; },
    send: async (endpoint) => { sent.push(endpoint); return { status: 201 }; },
  });
  await notifier.tick(); // the first read only learns what waits already
  assert.deepEqual(sent, []);
  now += 10_000;
  await notifier.tick();
  assert.equal(reads, 1, 'at most one read a minute');
  items = [...items, row('SPEC-b')];
  now += READ_MS;
  await notifier.tick();
  assert.deepEqual(sent.sort(), [FCM, MOZ].sort(), 'one push per device for the new row');
  now += READ_MS;
  await notifier.tick();
  assert.equal(sent.length, 2, 'a row already seen notifies no more');
  // Five rows within two minutes: none of them reaches a device notified less than five minutes ago.
  for (const ref of ['c', 'd', 'e', 'f', 'g']) {
    items = [...items, row(`SPEC-${ref}`)];
    now += 24_000;
    await notifier.tick();
  }
  assert.equal(sent.length, 2);
  now = NOW + 2 * READ_MS + DEVICE_GAP_MS;
  await notifier.tick();
  assert.equal(sent.length, 4, 'the folded rows notify each device once when its gap ends');
  // A watch row ("Info") reaches only the device that chose both kinds.
  items = [...items, row('SPEC-w', 'watch')];
  now += DEVICE_GAP_MS;
  await notifier.tick();
  assert.deepEqual(sent.slice(4), [MOZ]);
});

test('rows that appear while nobody is subscribed notify no later subscriber', async () => {
  let now = NOW;
  let subs = [{ owner: 'o', device: 'd1', endpoint: FCM, kind: 'all' }];
  let items = [row('SPEC-a')];
  const sent = [];
  const notifier = createNotifier({ now: () => now, list: () => subs, drop: () => {}, read: async () => ({ attention: { items } }), send: async (e) => { sent.push(e); return { status: 201 }; } });
  await notifier.tick();
  subs = [];
  now += READ_MS;
  await notifier.tick();
  items = [...items, row('SPEC-b')];
  subs = [{ owner: 'o', device: 'd2', endpoint: MOZ, kind: 'all' }];
  now += READ_MS;
  await notifier.tick();
  now += READ_MS - 500; // a timer that fires a little early still reads
  items = [...items, row('SPEC-c')];
  await notifier.tick();
  assert.deepEqual(sent, [MOZ], 'only the row new since the subscriber\'s first read');
});

test('the notifier reads nothing while no subscription exists', async () => {
  let reads = 0;
  const notifier = createNotifier({ list: () => [], read: async () => { reads += 1; return { attention: { items: [] } }; }, send: async () => ({ status: 201 }), drop: () => {} });
  await notifier.tick();
  assert.equal(reads, 0);
});

test('the push request has an empty body and the VAPID authorisation', async () => {
  const { stateDir } = project();
  const vapid = loadVapid(stateDir);
  const headers = pushHeaders(FCM, vapid, NOW);
  assert.equal(headers['Content-Length'], '0');
  assert.ok(Number(headers.TTL) > 0);
  const stub = stubPushService(201);
  assert.deepEqual(await sendPush(FCM, vapid, { request: stub.request, now: () => NOW }), { status: 201 });
  const [call] = stub.calls;
  assert.equal(call.url, FCM);
  assert.equal(call.options.method, 'POST');
  assert.equal(call.body.length, 0, 'no payload');
  assert.ok(call.options.timeout > 0, 'a timeout');
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=([A-Za-z0-9_-]+)$/.exec(call.options.headers.Authorization);
  assert.ok(m, call.options.headers.Authorization);
  assert.equal(m[4], vapid.publicKey);
  const claims = JSON.parse(Buffer.from(m[2], 'base64url').toString());
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.ok(claims.exp > NOW / 1000 && claims.exp <= NOW / 1000 + 24 * 3600);
  const raw = Buffer.from(vapid.publicKey, 'base64url');
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')));
  // A foreign endpoint is never called, even when handed to the sender directly.
  assert.deepEqual(await sendPush('https://evil.example/x', vapid, { request: stub.request }), { status: null });
  assert.equal(stub.calls.length, 1);
});

test('the summary holds counts only', () => {
  const rows = rowsOf({ attention: { items: [row('SPEC-a'), row('SPEC-b', 'act', 'review'), row('SPEC-c', 'watch'), row('SPEC-d', 'act', 'watch')] } }, NOW);
  assert.deepEqual(summaryOf(rows, null, NOW), { needs_you: 2, info: 1 }, 'a watch-only item adds no row');
  assert.deepEqual(summaryOf(rowsOf(null, NOW)), { needs_you: 0, info: 0 });
});

/** 86 attention items that make 22 rows: 8 asking to act, each Bead's records repeated. */
function eightySix() {
  const items = [];
  for (let n = 0; n < 22; n += 1) {
    const bead = `SPEC-r${n}`;
    const level = n < 8 ? 'act' : 'watch';
    const count = n < 20 ? 4 : 3; // 20 × 4 + 2 × 3 = 86
    for (let k = 0; k < count; k += 1) items.push(beadItem(bead, 'bead-blocked', { ref: `r${n}-${k}`, level }));
  }
  return items;
}

test('the summary counts the owner\'s visible rows, not the raw attention items', () => {
  const items = eightySix();
  assert.equal(items.length, 86);
  const rows = rowsOf({ attention: { items } }, NOW);
  assert.equal(rows.length, 22);
  assert.equal(rows.filter((r) => r.level === 'act').length, 8);
  const hidden = new Map([rows[0], rows[12]].map((r) => [r.key, { revision: r.revision, until: null }]));
  assert.deepEqual(summaryOf(rows, hidden, NOW), { needs_you: 7, info: 13 }, 'this owner dismissed two rows: 20');
  assert.deepEqual(summaryOf(rows, new Map(), NOW), { needs_you: 8, info: 14 }, 'another owner sees all 22');
});

test('only a new row or a new revision notifies; a raw item that adds no row notifies nobody', async () => {
  let now = NOW;
  let items = [beadItem('SPEC-a', 'session-blocked', { ref: 'sf-lead-spec-a-1', instance: '20261216T1000' })];
  const sent = [];
  const subs = [{ owner: 'o', device: 'd1', endpoint: FCM, kind: 'needs_you' }, { owner: 'o', device: 'd2', endpoint: MOZ, kind: 'all' }];
  const notifier = createNotifier({ now: () => now, list: () => subs, drop: () => {}, read: async () => ({ attention: { items } }),
    send: async (e) => { sent.push(e); return { status: 201 }; } });
  await notifier.tick();
  // A further stopped-session signal of an older session of the same Bead adds no row.
  items = [...items, beadItem('SPEC-a', 'session-blocked', { ref: 'sf-lead-spec-a-0', instance: '20261216T0900' })];
  now += READ_MS;
  assert.equal((await notifier.tick()).sent, 0);
  // The same row with a changed revision is new.
  items = [beadItem('SPEC-a', 'session-blocked', { ref: 'sf-lead-spec-a-1', instance: '20261216T1000', observation: 'again' })];
  now += READ_MS;
  await notifier.tick();
  assert.deepEqual(sent.sort(), [FCM, MOZ].sort());
  // A new informing row reaches only the device that chose both kinds.
  items = [...items, row('SPEC-w', 'watch')];
  now += DEVICE_GAP_MS;
  await notifier.tick();
  assert.deepEqual(sent.slice(2), [MOZ]);
});

test('the rows use the held delivery and tickets answers and wake no further read', async () => {
  const calls = [];
  const source = (name, data) => ({ current: async () => { calls.push(name); return { data }; }, snapshot: () => (data ? { data } : null) });
  const attention = { items: [beadItem('SPEC-a', 'ci-failing', { ref: 'pr-7' })] };
  const deps = { attentionSource: source('attention', attention), deliverySource: source('delivery', null), ticketsSource: source('tickets', null) };
  let reads = await readsOf(deps);
  assert.deepEqual(reads, { attention, delivery: null, tickets: null });
  assert.equal(rowsOf(reads, NOW).length, 1, 'no held delivery answer: built without it, as the phone does first');
  const delivery = { sections: { pulls: { state: 'ok', items: [] }, merged: { state: 'ok', items: [] } } };
  deps.deliverySource = source('delivery', delivery);
  reads = await readsOf(deps);
  assert.equal(rowsOf(reads, NOW).length, 0, 'the held delivery answer says PR 7 is closed');
  assert.deepEqual(calls, ['attention', 'attention'], 'only the attention read is asked');
});

test('the row model loads on the server without a browser global', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = "for (const k of ['window','document','localStorage']) if (k in globalThis) throw new Error(k); await import('./server/notifications/notifier.js'); console.log('ok')";
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.stdout.trim(), 'ok', out.stderr);
});

// --- medium: the routes on a real server ------------------------------------------------------------

async function startServer(where, { notifications = true, push = stubPushService(), items = [row('SPEC-a')] } = {}) {
  const sessionCheck = {
    check: (req) => (req.headers['x-test-session']
      ? { ok: true, session: { id: String(req.headers['x-test-session']) } }
      : { ok: false, status: 401, code: 'login_required', message: 'log in' }),
  };
  const attention = { list: items, current: async () => ({ at: NOW, data: { items: attention.list }, stale: false, error: null }), snapshot: () => null };
  const deps = { stateDir: where.stateDir, root: where.root, secrets: { current: () => SECRET }, now: () => NOW, notifications, pushRequest: push.request, attentionSource: attention };
  const server = createConsoleServer({ address: '127.0.0.1', port: 0, assets: new Map(), sessionCheck, routes: [notificationsRoute, plannerRoute], deps });
  const { port } = await server.listen();
  cleanups.push(() => server.close());
  return { port, deps, push, attention };
}

function device(port, session) {
  let cookie = null;
  const origin = `http://127.0.0.1:${port}`;
  const answers = [];
  const call = async (method, path, body) => {
    const headers = { 'x-test-session': session };
    if (cookie) headers.cookie = cookie;
    if (method === 'POST') Object.assign(headers, { origin, 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, session) });
    const answer = await fetch(`${origin}${path}`, { method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined });
    const set = answer.headers.get('set-cookie');
    if (set) {
      const [pair] = set.split(';');
      cookie = pair.endsWith('=') ? null : pair;
    }
    const text = await answer.text();
    answers.push(text);
    return { status: answer.status, body: JSON.parse(text) };
  };
  return { get: (path) => call('GET', path), post: (path, body) => call('POST', path, body), answers };
}

const N = '/api/v1/planner/owner/notifications';

test('with the setting off every route answers `unavailable` and no request leaves the host', async () => {
  const where = project();
  const push = stubPushService();
  const { port, deps } = await startServer(where, { notifications: false, push });
  const laptop = device(port, 'session-laptop');
  assert.equal((await laptop.post('/api/v1/planner/owner/enrol', {})).status, 201);
  for (const [method, path] of [['GET', N], ['GET', `${N}/summary`], ['POST', `${N}/subscribe`], ['POST', `${N}/unsubscribe`]]) {
    const answer = method === 'GET' ? await laptop.get(path) : await laptop.post(path, { endpoint: FCM, kind: 'all' });
    assert.equal(answer.status, 503, path);
    assert.equal(answer.body.error.code, 'unavailable');
  }
  assert.equal(existsSync(join(where.stateDir, 'notifications')), false, 'no key is made');
  assert.equal(push.calls.length, 0);
  assert.equal(notificationsRoute.start(deps)(), undefined, 'start makes no notifier');
  assert.equal(push.calls.length, 0);
});

test('a subscription is stored per device, refused for a foreign endpoint, and needs the owner checks', async () => {
  const where = project();
  const { port } = await startServer(where);
  const laptop = device(port, 'session-laptop');
  assert.equal((await laptop.get(N)).body.error.code, 'owner_required', 'a login alone subscribes nothing');
  await laptop.post('/api/v1/planner/owner/enrol', {});
  assert.equal((await laptop.post(`${N}/subscribe`, { endpoint: 'http://fcm.googleapis.com/x', kind: 'all' })).body.error.code, 'endpoint_refused');
  assert.equal((await laptop.post(`${N}/subscribe`, { endpoint: 'https://10.0.0.1/x', kind: 'all' })).body.error.code, 'endpoint_refused');
  assert.equal((await laptop.post(`${N}/subscribe`, { endpoint: FCM, kind: 'everything' })).status, 400);
  assert.equal((await laptop.post(`${N}/subscribe`, { endpoint: FCM, kind: 'all', replies: 'yes' })).status, 400, 'replies is a boolean');
  assert.deepEqual((await laptop.post(`${N}/subscribe`, { endpoint: FCM, kind: 'needs_you' })).body, { subscribed: true, kind: 'needs_you', replies: false }, 'the reply choice is off by default');
  assert.equal((await laptop.get(N)).body.replies, false);
  assert.deepEqual((await laptop.post(`${N}/subscribe`, { endpoint: FCM, kind: 'needs_you', replies: true })).body, { subscribed: true, kind: 'needs_you', replies: true });
  const status = (await laptop.get(N)).body;
  assert.equal(status.subscribed, true);
  assert.equal(status.replies, true, 'the reply choice is stored');
  assert.match(status.public_key, /^[A-Za-z0-9_-]{87}$/);
  assert.deepEqual((await laptop.get(`${N}/summary`)).body, { needs_you: 1, info: 0, replies: 0 }, 'counts only');
  // Without the CSRF token the reply choice is not stored.
  const noCsrf = await fetch(`http://127.0.0.1:${port}${N}/subscribe`, { method: 'POST', headers: { 'x-test-session': 'session-laptop', origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: FCM, kind: 'all', replies: false }) });
  assert.equal(noCsrf.status, 403);
  assert.equal((await laptop.get(N)).body.replies, true);
  // A login without an enrolled device stores no choice.
  const stranger = device(port, 'session-stranger');
  assert.equal((await stranger.post(`${N}/subscribe`, { endpoint: MOZ, kind: 'all', replies: true })).body.error.code, 'owner_required');
  // Without the CSRF token nothing changes.
  const raw = await fetch(`http://127.0.0.1:${port}${N}/unsubscribe`, { method: 'POST', headers: { 'x-test-session': 'session-laptop', origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(raw.status, 403);
  // Without an Origin, or with a foreign one, the policy refuses the change before the route.
  for (const origin of [undefined, 'http://evil.example']) {
    const headers = { 'x-test-session': 'session-laptop', 'content-type': 'application/json', 'x-nogg-csrf': csrfToken(SECRET, 'session-laptop') };
    if (origin) headers.origin = origin;
    const refused = await fetch(`http://127.0.0.1:${port}${N}/unsubscribe`, { method: 'POST', headers, body: '{}' });
    assert.equal(refused.status, 403, String(origin));
  }
  assert.equal((await laptop.get(N)).body.subscribed, true, 'still subscribed after the refused changes');
  assert.equal((await laptop.post(`${N}/unsubscribe`, {})).body.subscribed, false);
  assert.equal((await laptop.get(N)).body.subscribed, false);
});

test('a stub push service answering 410 removes the subscription', async () => {
  const where = project();
  const push = stubPushService((url) => (url === FCM ? 410 : 201));
  const { port, deps, attention } = await startServer(where, { push });
  const laptop = device(port, 'session-laptop');
  await laptop.post('/api/v1/planner/owner/enrol', {});
  await laptop.post(`${N}/subscribe`, { endpoint: FCM, kind: 'all' });
  let now = NOW;
  const notifier = notifierFor({ ...deps, now: () => now });
  await notifier.tick();
  attention.list = [...attention.list, row('SPEC-new')];
  now += READ_MS;
  assert.equal((await notifier.tick()).sent, 1);
  assert.equal(push.calls.length, 1);
  assert.equal(push.calls[0].body.length, 0);
  assert.equal((await laptop.get(N)).body.subscribed, false, 'dropped after 410');
});

test('revoking a device deletes its subscription', async () => {
  const where = project();
  const { port } = await startServer(where);
  const laptop = device(port, 'session-laptop');
  const phone = device(port, 'session-phone');
  await laptop.post('/api/v1/planner/owner/enrol', {});
  const { code } = (await laptop.post('/api/v1/planner/owner/pair-code', {})).body;
  const paired = await phone.post('/api/v1/planner/owner/pair', { code });
  assert.equal(paired.status, 201);
  await phone.post(`${N}/subscribe`, { endpoint: MOZ, kind: 'all' });
  const pushDir = () => readdirSync(join(where.stateDir, 'planner', 'owners')).flatMap((owner) => {
    const dir = join(where.stateDir, 'planner', 'owners', owner, 'push');
    return existsSync(dir) ? readdirSync(dir) : [];
  });
  assert.deepEqual(pushDir(), [`${paired.body.device}.json`]);
  assert.equal((await laptop.post(`/api/v1/planner/owner/devices/${paired.body.device}/revoke`, {})).status, 200);
  assert.deepEqual(pushDir(), []);
});

test('the key file is created with mode 0600 and never appears in an answer or the audit', async () => {
  const where = project();
  const { port, deps } = await startServer(where);
  notificationsRoute.start(deps)();
  const path = join(where.stateDir, 'notifications', 'vapid.json');
  // eslint-disable-next-line no-bitwise
  assert.equal(statSync(path).mode & 0o777, 0o600);
  // eslint-disable-next-line no-bitwise
  assert.equal(statSync(join(where.stateDir, 'notifications')).mode & 0o777, 0o700);
  const { d } = JSON.parse(readFileSync(path, 'utf8'));
  const laptop = device(port, 'session-laptop');
  await laptop.post('/api/v1/planner/owner/enrol', {});
  await laptop.post(`${N}/subscribe`, { endpoint: FCM, kind: 'all' });
  await laptop.get(N);
  await laptop.get(`${N}/summary`);
  await laptop.post(`${N}/unsubscribe`, {});
  const audit = join(where.stateDir, 'planner', 'audit.jsonl');
  const seen = [...laptop.answers, existsSync(audit) ? readFileSync(audit, 'utf8') : ''].join('\n');
  assert.equal(seen.includes(d), false);
  assert.equal(seen.includes('secret title'), false, 'no row text either');
  // A second start reuses the key; a key file others may read is refused.
  assert.equal(loadVapid(where.stateDir).publicKey, (await laptop.get(N)).body.public_key);
  const { chmodSync } = await import('node:fs');
  chmodSync(path, 0o644);
  assert.throws(() => loadVapid(where.stateDir), /private/);
});

test('the push authorisation names the configured contact as sub, else the project URL', () => {
  const claims = (vapid) => JSON.parse(Buffer.from(vapid.authorization(FCM, NOW).split(' ')[1].slice(2).split('.')[1], 'base64url').toString());
  const where = project();
  assert.equal(claims(loadVapid(where.stateDir, 'mailto:ops@example.org')).sub, 'mailto:ops@example.org');
  assert.equal(claims(loadVapid(where.stateDir)).sub, 'https://github.com/JoMe92/nogging');
  assert.equal(claims(loadVapid(where.stateDir, null)).sub, 'https://github.com/JoMe92/nogging');
  assert.equal(claims(vapidFor({ stateDir: where.stateDir, notificationsContact: 'https://example.org/ops' })).sub, 'https://example.org/ops');
});

const CONTACTS = JSON.parse(readFileSync(new URL('./helpers/push-contacts.json', import.meta.url), 'utf8'));

test('the Console checks a contact with the rule of `nogg api version`, from the shared list', () => {
  assert.ok(CONTACTS.refused.includes('https://\\evil') && CONTACTS.refused.some((c) => c.length === 257));
  for (const contact of CONTACTS.accepted) assert.equal(validContact(contact), contact, contact);
  for (const contact of [...CONTACTS.refused, null, 42, ['mailto:a@b']]) assert.equal(validContact(contact), null, JSON.stringify(contact));
});

test('a key pair loaded with a refused contact signs with the project URL', () => {
  const claims = (vapid) => JSON.parse(Buffer.from(vapid.authorization(FCM, NOW).split(' ')[1].slice(2).split('.')[1], 'base64url').toString());
  const where = project();
  for (const contact of CONTACTS.refused) assert.equal(claims(loadVapid(where.stateDir, contact)).sub, 'https://github.com/JoMe92/nogging', JSON.stringify(contact));
});

// --- small: the worker's push handler and the Mehr control ----------------------------------------

import { runInNewContext } from 'node:vm';
import { loadAssets } from '../server/assets.js';
import { stampBuild } from '../server/build-info.js';
import { find, findAll, textOf } from './helpers/fake-dom.js';
import { buildNotificationControl, stateOf } from '../web/notifications.js';

const WEB_DIR = new URL('../web/', import.meta.url).pathname;

/** The stamped sw.js in a sandbox whose fetch answers `answer`; records what it shows and opens. */
function pushWorker(answer, windows = []) {
  const assets = loadAssets(WEB_DIR);
  stampBuild(assets);
  const listeners = {};
  const shown = [];
  const opened = [];
  const fetched = [];
  const stored = new Map();
  const caches = {
    open: async (name) => ({ put: async (key, response) => { stored.set(`${name} ${key}`, JSON.parse(await response.text())); } }),
  };
  const self = {
    location: { origin: 'http://127.0.0.1:8080' },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    registration: { showNotification: async (title, options) => { shown.push({ title, options }); } },
    clients: { matchAll: async () => windows, openWindow: async (url) => { opened.push(url); } },
  };
  runInNewContext(assets.get('/sw.js').body.toString('utf8'), { self, URL, Promise, Response, Date, caches, fetch: async (url, init) => { fetched.push([url, init]); return answer(); } });
  const fire = async (type, extra = {}) => {
    let waited = null;
    listeners[type]({ ...extra, waitUntil: (p) => { waited = p; } });
    await waited;
  };
  return { fire, shown, opened, fetched, stored };
}

test('a push shows a German count from the counts-only summary, or the generic text, and never an action', async () => {
  const ok = (body) => async () => ({ ok: true, json: async () => body });
  let worker = pushWorker(ok({ needs_you: 3, info: 2 }));
  await worker.fire('push', { data: null });
  assert.equal(worker.shown[0].options.actions, undefined, 'no action buttons');
  assert.deepEqual(worker.fetched[0][0], '/api/v1/planner/owner/notifications/summary');
  assert.equal(worker.shown[0].title, message('notify.push.count', { count: 5 }), 'the sum of both counts, as the phone bar shows');
  worker = pushWorker(ok({ needs_you: 0, info: 2 }));
  await worker.fire('push');
  assert.equal(worker.shown[0].title, message('notify.push.count', { count: 2 }));
  worker = pushWorker(ok({ needs_you: 0, info: 0 }));
  await worker.fire('push');
  assert.equal(worker.shown[0].title, message('notify.push.generic'));
  worker = pushWorker(async () => { throw new TypeError('offline'); });
  await worker.fire('push');
  assert.equal(worker.shown[0].title, message('notify.push.generic'), 'unreachable: the generic text');
  worker = pushWorker(async () => ({ ok: false, json: async () => ({}) }));
  await worker.fire('push');
  assert.equal(worker.shown[0].title, message('notify.push.generic'), 'login expired: the generic text');
  let closed = 0;
  await worker.fire('notificationclick', { notification: { close: () => { closed += 1; } }, action: '' });
  assert.equal(closed, 1);
  assert.deepEqual(worker.opened, ['/#/cockpit?card=newest'], 'a tap opens the waiting list');
});

test('Mehr offers the choice only on an enrolled device with notifications on', async () => {
  assert.deepEqual(stateOf({ status: 503, body: { error: { code: 'unavailable' } } }), { state: 'off' });
  assert.deepEqual(stateOf({ status: 403, body: { error: { code: 'owner_required' } } }), { state: 'enrol' });
  assert.deepEqual(stateOf({ status: 200, body: { public_key: 'AQ', subscribed: true, kind: 'all' } }), { state: 'ready', choice: 'all', replies: false, key: 'AQ' });
  const env = { supported: true, permission: async () => 'granted', registration: async () => registration };
  const posted = [];
  const registration = { pushManager: { getSubscription: async () => null, subscribe: async (options) => ({ endpoint: FCM, options }) } };
  let status = { status: 503, body: { error: { code: 'unavailable' } } };
  const api = { status: async () => status, post: async (path, body) => { posted.push([path, body]); return { status: 200, body: {} }; } };
  const control = buildNotificationControl({ api, env });
  await control.render();
  assert.match(textOf(control.node), /aus \(console\.notifications\)/);
  assert.equal(find(control.node, (n) => n.tag === 'select'), null);
  status = { status: 403, body: { error: { code: 'owner_required' } } };
  await control.render();
  assert.match(textOf(control.node), /zuerst unter Geräte/);
  const devices = find(control.node, (n) => n.tag === 'a');
  assert.equal(devices?.attrs.href, '#/devices', 'the unenrolled row links Geräte');
  const key = Buffer.alloc(65, 4).toString('base64url');
  status = { status: 200, body: { public_key: key, subscribed: false, kind: null } };
  await control.render();
  assert.equal(find(control.node, (n) => n.tag === 'select'), null, 'no choice of topics while off');
  const on = find(control.node, (n) => n.tag === 'button');
  assert.equal(textOf(on), 'Benachrichtigungen einschalten');
  status = { status: 200, body: { public_key: key, subscribed: true, kind: 'needs_you' } };
  await on.listeners.click[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(posted, [['subscribe', { endpoint: FCM, kind: 'needs_you', replies: false }]], 'one tap: only the endpoint, the kind and the reply choice go to the Console');
  const select = find(control.node, (n) => n.tag === 'select');
  assert.deepEqual(findAll(select, (n) => n.tag === 'option').map(textOf), ['Aus', 'Braucht dich', 'Braucht dich und Info']);
  assert.equal(select.value, 'needs_you', 'the choice of topics shows once on');
  // A browser subscription made with another key is replaced; a refusal by the Console says it failed.
  let dropped = 0;
  registration.pushManager.getSubscription = async () => ({ endpoint: MOZ, options: { applicationServerKey: new Uint8Array(65).buffer }, unsubscribe: async () => { dropped += 1; } });
  api.post = async (path, body) => { posted.push([path, body]); return { status: 400, body: {} }; };
  const again = find(control.node, (n) => n.tag === 'select');
  again.value = 'all';
  await again.listeners.change[0]();
  assert.equal(dropped, 1);
  assert.deepEqual(posted.at(-1), ['subscribe', { endpoint: FCM, kind: 'all', replies: false }]);
  assert.match(textOf(control.node), /konnte nicht geändert werden/);
});

test('a tap beside a window the worker does not control focuses it; with no window it opens the list', async () => {
  let focused = 0;
  const win = { url: 'http://127.0.0.1:8080/#/cockpit', navigate: async () => { throw new TypeError('not controlled'); }, focus: async () => { focused += 1; } };
  let worker = pushWorker(async () => ({ ok: false }), [win]);
  await worker.fire('notificationclick', { notification: { close() {} }, action: '' });
  assert.equal(focused, 1);
  assert.deepEqual(worker.opened, []);
  worker = pushWorker(async () => ({ ok: false }), []);
  await worker.fire('notificationclick', { notification: { close() {} }, action: '' });
  assert.deepEqual(worker.opened, ['/#/cockpit?card=newest']);
});

// --- small: the Orchestrator's new replies (console-chat-ux-3 Decision 5) ---------------------------

function replyNotifier(subs, { start = 0 } = {}) {
  let now = start;
  let newest = 10;
  const sent = [];
  const notifier = createNotifier({
    now: () => now, list: () => subs, drop: () => {},
    read: async () => ({ attention: { items: [] } }),
    readReplies: async () => ({ conversations: [
      { identity: { session: 'nogg-lead-x', agent: 'pi', role: 'lead', conversation: 'c-lead' }, newest: 99, unknown: false },
      { identity: { session: 'nogg-orchestrator-x', agent: 'claude', role: 'orchestrator', conversation: 'c-orc' }, newest, unknown: false },
    ] }),
    send: async (endpoint) => { sent.push(endpoint); return { status: 201 }; },
  });
  return { notifier, sent, step: (ms) => { now += ms; }, reply: () => { newest += 1; } };
}

test('a new Orchestrator reply owes a push only to devices with the reply choice, folded by the gap', async () => {
  const subs = [
    { owner: 'o', device: 'phone', endpoint: FCM, kind: 'needs_you', replies: true },
    { owner: 'o', device: 'laptop', endpoint: MOZ, kind: 'all', replies: false },
  ];
  const { notifier, sent, step, reply } = replyNotifier(subs);
  assert.equal((await notifier.tick()).sent, 0, 'the first read only learns the position');
  assert.equal(notifier.repliesOf('phone'), 0);
  step(READ_MS);
  assert.equal((await notifier.tick()).sent, 0, 'no advance, no push');
  reply();
  step(READ_MS);
  await notifier.tick();
  assert.deepEqual(sent, [FCM], 'only the device with the reply choice');
  assert.equal(notifier.repliesOf('phone'), 1);
  assert.equal(notifier.repliesOf('laptop'), 0);
  for (let i = 0; i < 3; i += 1) {
    reply();
    step(READ_MS);
    await notifier.tick();
  }
  assert.equal(sent.length, 1, 'three replies inside the gap send nothing yet');
  step(DEVICE_GAP_MS);
  await notifier.tick();
  assert.deepEqual(sent, [FCM, FCM], 'folded into one push');
  assert.equal(notifier.repliesOf('phone'), 3, 'whose summary counts three');
});

test('replies folded into a waiting push are announced by the next push', async () => {
  const subs = [{ owner: 'o', device: 'phone', endpoint: FCM, kind: 'all', replies: true }];
  let items = [];
  let now = 0;
  let newest = 1;
  const sent = [];
  const notifier = createNotifier({
    now: () => now, list: () => subs, drop: () => {}, read: async () => ({ attention: { items } }),
    readReplies: async () => ({ conversations: [{ identity: { session: 's', agent: 'claude', role: 'orchestrator', conversation: 'c' }, newest, unknown: false }] }),
    send: async (e) => { sent.push(e); return { status: 201 }; },
  });
  await notifier.tick();
  items = [row('SPEC-new')];
  newest = 2;
  now += READ_MS;
  await notifier.tick();
  assert.equal(sent.length, 1);
  assert.equal(notifier.repliesOf('phone'), 0, 'a waiting push announces no reply and opens the list');
  now += DEVICE_GAP_MS;
  await notifier.tick();
  assert.equal(sent.length, 2);
  assert.equal(notifier.repliesOf('phone'), 1, 'the folded reply comes with the next push');
});

test('replies while no device chose them notify nobody later, and a new conversation is only learnt', async () => {
  const subs = [{ owner: 'o', device: 'phone', endpoint: FCM, kind: 'needs_you', replies: false }];
  const { notifier, sent, step, reply } = replyNotifier(subs);
  await notifier.tick();
  reply();
  step(READ_MS);
  await notifier.tick();
  assert.equal(sent.length, 0);
  subs[0].replies = true;
  step(READ_MS);
  assert.equal((await notifier.tick()).sent, 0, 'the first read after opting in only learns');
  assert.equal(orchestratorPosition({ conversations: [{ identity: { role: 'orchestrator', session: 's', agent: 'claude', conversation: 'c' }, newest: null, unknown: true }] }), null, 'unknown is no position');
  assert.equal(orchestratorPosition(null), null);
});

test('a reply push opens the Orchestrator conversation; a waiting push still opens the list', async () => {
  const ok = (body) => async () => ({ ok: true, json: async () => body });
  let worker = pushWorker(ok({ needs_you: 2, info: 0, replies: 3 }));
  await worker.fire('push');
  assert.equal(worker.shown[0].title, message('notify.push.replies', { count: 3 }));
  await worker.fire('notificationclick', { notification: { close() {}, data: worker.shown[0].options.data }, action: '' });
  assert.deepEqual(worker.opened, ['/#/chat']);
  worker = pushWorker(ok({ needs_you: 2, info: 0, replies: 0 }));
  await worker.fire('push');
  assert.equal(worker.shown[0].title, message('notify.push.count', { count: 2 }));
  await worker.fire('notificationclick', { notification: { close() {}, data: worker.shown[0].options.data }, action: '' });
  assert.deepEqual(worker.opened, ['/#/cockpit?card=newest']);
  worker = pushWorker(ok({}));
  await worker.fire('notificationclick', { notification: { close() {}, data: { open: 'https://evil.example/' } }, action: '' });
  assert.deepEqual(worker.opened, ['/#/cockpit?card=newest'], 'only the two known targets open');
});

test('Mehr offers the reply choice only with notifications on and sends it with the subscription', async () => {
  const posted = [];
  const registration = { pushManager: { getSubscription: async () => null, subscribe: async (options) => ({ endpoint: FCM, options }) } };
  const env = { supported: true, permission: async () => 'granted', registration: async () => registration };
  const key = Buffer.alloc(65, 4).toString('base64url');
  let status = { status: 200, body: { public_key: key, subscribed: false, kind: null } };
  const api = { status: async () => status, post: async (path, body) => { posted.push([path, body]); return { status: 200, body: {} }; } };
  const control = buildNotificationControl({ api, env });
  await control.render();
  assert.equal(find(control.node, (n) => n.tag === 'input'), null, 'no reply choice while notifications are off');
  status = { status: 200, body: { public_key: key, subscribed: true, kind: 'needs_you', replies: false } };
  await control.render();
  const box = find(control.node, (n) => n.tag === 'input');
  assert.equal(box.checked, false, 'off until the owner turns it on');
  assert.match(textOf(control.node), new RegExp(message('notify.replies')));
  box.checked = true;
  await box.listeners.change[0]();
  assert.deepEqual(posted.at(-1), ['subscribe', { endpoint: FCM, kind: 'needs_you', replies: true }]);
});

test('the catalogs hold the reply texts in German and English', () => {
  for (const key of ['notify.replies', 'notify.push.replies']) {
    assert.ok(CATALOGS.de[key] && CATALOGS.en[key], key);
  }
  assert.equal(CATALOGS.de['notify.push.replies'], 'Neue Antworten des Orchestrators: {count}', 'sw.js holds a copy of this text');
});

// --- small: the tap's target and the pending cache (console-chat-first-stage-2 Decision 6) -------

test('a waiting push\'s tap targets Wartet with card=newest and a reply push\'s targets #/chat', async () => {
  const ok = (body) => async () => ({ ok: true, json: async () => body });
  let worker = pushWorker(ok({ needs_you: 1, info: 0 }));
  await worker.fire('push');
  assert.equal(worker.shown[0].options.data.open, '/#/cockpit?card=newest');
  const before = Date.now();
  await worker.fire('notificationclick', { notification: { close() {}, data: worker.shown[0].options.data } });
  assert.deepEqual(worker.opened, ['/#/cockpit?card=newest']);
  const entry = worker.stored.get('nogging-pending /__nogging-pending');
  assert.equal(entry.target, '#/cockpit?card=newest', 'the target is kept before the window opens');
  assert.ok(entry.at >= before && entry.at <= Date.now());
  worker = pushWorker(ok({ replies: 2 }));
  await worker.fire('push');
  await worker.fire('notificationclick', { notification: { close() {}, data: worker.shown[0].options.data } });
  assert.deepEqual(worker.opened, ['/#/chat']);
  assert.equal(worker.stored.get('nogging-pending /__nogging-pending').target, '#/chat');
});

test('an open window is focused and navigated, and no pending target is kept', async () => {
  const went = [];
  let focused = 0;
  const win = { url: 'http://127.0.0.1:8080/#/board', navigate: async (url) => { went.push(url); return win; }, focus: async () => { focused += 1; } };
  const worker = pushWorker(async () => ({ ok: false }), [win]);
  await worker.fire('notificationclick', { notification: { close() {} } });
  assert.deepEqual(went, ['/#/cockpit?card=newest']);
  assert.equal(focused, 1);
  assert.deepEqual(worker.opened, []);
  assert.equal(worker.stored.size, 0);
});
