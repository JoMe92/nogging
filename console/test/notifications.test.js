// TASK-CAX-008: opt-in push notifications with an empty payload. Small: the endpoint allow-list,
// the notifier's once-per-row and once-per-five-minutes rule, the push request and the counts-only
// summary. Medium: the routes on a real server on 127.0.0.1 port 0 with a fixed login, the real
// CSRF check and a stub push service in place of the outbound HTTPS request; nothing sleeps.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createPublicKey, verify } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allowedEndpoint, loadVapid, pushHeaders, sendPush } from '../server/notifications/push.js';
import { DEVICE_GAP_MS, READ_MS, createNotifier, summaryOf } from '../server/notifications/notifier.js';
import { notificationsEnabled } from '../server/notifications/config.js';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const FCM = 'https://fcm.googleapis.com/fcm/send/device-one';
const MOZ = 'https://updates.push.services.mozilla.com/wpush/v2/device-two';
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

const row = (ref, group = 'decision') => ({ kind: 'bead-blocked', ref, group, title: `secret title ${ref}` });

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
    read: async () => { reads += 1; return { items }; },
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

test('the notifier reads nothing while no subscription exists', async () => {
  let reads = 0;
  const notifier = createNotifier({ list: () => [], read: async () => { reads += 1; return { items: [] }; }, send: async () => ({ status: 201 }), drop: () => {} });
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
  const summary = summaryOf({ items: [row('SPEC-a'), row('SPEC-b', 'review'), row('SPEC-c', 'watch')] });
  assert.deepEqual(summary, { needs_you: 2, info: 1 });
  assert.deepEqual(summaryOf(null), { needs_you: 0, info: 0 });
});

test('console.notifications is on only when it is literally true', () => {
  const { root } = project();
  assert.equal(notificationsEnabled(root), false);
  writeFileSync(join(root, '.nogging', 'config.json'), JSON.stringify({ console: { notifications: 'true' } }));
  assert.equal(notificationsEnabled(root), false);
  writeFileSync(join(root, '.nogging', 'config.json'), JSON.stringify({ console: { notifications: true } }));
  assert.equal(notificationsEnabled(root), true);
});

