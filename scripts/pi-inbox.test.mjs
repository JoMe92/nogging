// Small tests of the Pi lifecycle extension's inbox (TASK-PIH-006, design
// Decisions 7, 14 and 16), run by scripts/pi-inbox.test.sh with Node's type
// stripping. A fake `pi` records `sendUserMessage`; the inbox is a temporary
// directory; no real Pi, model or network is involved.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";

const extension = process.env.PI_LIFECYCLE_EXTENSION;
const mod = await import(extension);
const { openInbox, prepareInbox, entryProblem, writeReadyMarker, removeReadyMarker, INBOX_MAX_BYTES, INBOX_PROTOCOL } = mod;
const uid = process.getuid();
let seq = 0;
const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function tempInbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inbox-"));
  roots.push(root);
  const dir = path.join(root, "sf-lead-x.pi-inbox");
  fs.mkdirSync(dir, { mode: 0o700 });
  return { root, dir };
}

function put(dir, text, { id, mode = 0o600, body } = {}) {
  id = id ?? `${++seq}-${String(seq).padStart(8, "0")}abcdef`;
  const file = path.join(dir, `${id}.msg.json`);
  fs.writeFileSync(file, body ?? JSON.stringify({ id, text, deliver: "prompt" }), { mode });
  fs.chmodSync(file, mode);
  return id;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function ledger(dir) {
  const file = path.join(dir, "ledger.json");
  return fs.existsSync(file) ? Object.fromEntries(readJson(file).entries.map((e) => [e.id, e.state])) : {};
}

// An inbox the test drives by hand: no watcher, no timer.
function manual(dir, state = () => "idle", extra = {}) {
  const submitted = [];
  const inbox = openInbox({
    dir, uid, state, watch: null, setInterval: () => 1, clearInterval: () => {}, defer: () => {},
    submit: (text) => submitted.push(text), ...extra,
  });
  assert.ok(inbox, "the inbox opens");
  return { inbox, submitted };
}

test("a message is delivered once and acknowledged as started", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const id = put(dir, "Claim Bead SPEC-x");
  assert.deepEqual(inbox.scan(), [{ id, status: "started" }]);
  assert.deepEqual(submitted, ["Claim Bead SPEC-x"]);
  const ack = readJson(path.join(dir, `${id}.ack.json`));
  assert.equal(ack.id, id);
  assert.equal(ack.status, "started");
  assert.equal(fs.statSync(path.join(dir, `${id}.ack.json`)).mode & 0o777, 0o600);
  assert.equal(ledger(dir)[id], "started");
  assert.ok(!fs.existsSync(path.join(dir, `${id}.msg.json`)) && !fs.existsSync(path.join(dir, `${id}.msg.taken`)));
  assert.deepEqual(inbox.scan(), [], "a second scan finds nothing");
  assert.equal(submitted.length, 1);
});

test("a follow-up while a run is active is acknowledged as queued", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir, () => "running");
  const id = put(dir, "also do this");
  assert.deepEqual(inbox.scan(), [{ id, status: "queued" }]);
  assert.equal(readJson(path.join(dir, `${id}.ack.json`)).status, "queued");
  assert.deepEqual(submitted, ["also do this"]);
});

test("started versus queued: one start per scan, the next waits for the run", () => {
  const { dir } = tempInbox();
  let state = "idle";
  const { inbox, submitted } = manual(dir, () => state);
  const first = put(dir, "first");
  const second = put(dir, "second");
  assert.deepEqual(inbox.scan(), [{ id: first, status: "started" }]);
  assert.ok(fs.existsSync(path.join(dir, `${second}.msg.json`)), "the second message is left for the next scan");
  state = "running";
  assert.deepEqual(inbox.scan(), [{ id: second, status: "queued" }]);
  assert.deepEqual(submitted, ["first", "second"]);
});

test("nothing is taken while Pi is busy compacting", () => {
  const { dir } = tempInbox();
  let state = "busy";
  const { inbox, submitted } = manual(dir, () => state);
  const id = put(dir, "wait");
  assert.deepEqual(inbox.scan(), []);
  assert.ok(fs.existsSync(path.join(dir, `${id}.msg.json`)));
  state = "idle";
  assert.deepEqual(inbox.scan(), [{ id, status: "started" }]);
  assert.deepEqual(submitted, ["wait"]);
});

test("A planted link is not followed", () => {
  const { root, dir } = tempInbox();
  const target = path.join(root, "elsewhere.json");
  const id = "7-0000000077abcdef";
  fs.writeFileSync(target, JSON.stringify({ id, text: "planted", deliver: "prompt" }), { mode: 0o600 });
  fs.symlinkSync(target, path.join(dir, `${id}.msg.json`));
  const { inbox, submitted } = manual(dir);
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.deepEqual(submitted, []);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "a symbolic link");
  assert.ok(fs.lstatSync(path.join(dir, `${id}.msg.rejected`)).isSymbolicLink(), "the link itself is moved aside");
  assert.equal(readJson(target).text, "planted", "its target is untouched");
});

test("a world-writable message is rejected", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const id = put(dir, "loose", { mode: 0o666 });
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "group- or world-writable");
  assert.deepEqual(submitted, []);
});

test("a message owned by another user is rejected", () => {
  const stats = { isSymbolicLink: () => false, isFile: () => true, uid: uid + 1, mode: 0o100600, size: 10 };
  assert.equal(entryProblem(stats, uid), "owned by another user");
  assert.equal(entryProblem({ ...stats, uid }, uid), "");
  assert.equal(entryProblem({ ...stats, uid, isFile: () => false }, uid), "not a regular file");
});

test("an oversize message is rejected", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const id = put(dir, "x".repeat(INBOX_MAX_BYTES));
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "larger than 64 KiB");
  assert.deepEqual(submitted, []);
});

test("a malformed message is moved aside with its reason", () => {
  const { dir } = tempInbox();
  const { inbox, submitted } = manual(dir);
  const bad = put(dir, "", { body: "{not json" });
  const other = put(dir, "", { body: JSON.stringify({ id: "1-ffffffffffff", text: "spoofed" }) });
  const mode = put(dir, "", { body: JSON.stringify({ id: "x", text: "t", deliver: "steer" }) });
  inbox.scan();
  assert.equal(readJson(path.join(dir, `${bad}.rejected.json`)).reason, "not valid JSON");
  assert.equal(readJson(path.join(dir, `${other}.rejected.json`)).reason, "its id does not match the file name");
  assert.ok(readJson(path.join(dir, `${mode}.rejected.json`)).reason);
  assert.deepEqual(submitted, []);
});

test("a second reader cannot take the same file", () => {
  const { dir } = tempInbox();
  const first = manual(dir);
  // The second reader sees the file, and the first takes it before the second can.
  const second = manual(dir, () => {
    first.inbox.scan();
    return "idle";
  });
  const id = put(dir, "once");
  assert.deepEqual(second.inbox.scan(), []);
  assert.deepEqual(first.submitted, ["once"]);
  assert.deepEqual(second.submitted, []);
  assert.equal(readJson(path.join(dir, `${id}.ack.json`)).status, "started");
});

test("A crash between take and acknowledgement is not resent", () => {
  const { dir } = tempInbox();
  // What a crash after the take leaves: the ledger names the ID as taken and
  // the claimed file is still there.
  const id = "3-00000000aaaabbbb";
  fs.writeFileSync(path.join(dir, `${id}.msg.taken`), JSON.stringify({ id, text: "maybe ran", deliver: "prompt" }), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "ledger.json"), JSON.stringify({ version: 1, entries: [{ id, state: "taken" }] }), { mode: 0o600 });
  // A crash between the claim and the ledger write: no ledger entry at all.
  const early = "4-00000000ccccdddd";
  fs.writeFileSync(path.join(dir, `${early}.msg.taken`), JSON.stringify({ id: early, text: "claimed", deliver: "prompt" }), { mode: 0o600 });
  const { inbox, submitted } = manual(dir); // the restart
  assert.equal(readJson(path.join(dir, `${id}.ack.json`)).status, "unknown");
  assert.equal(readJson(path.join(dir, `${early}.ack.json`)).status, "unknown");
  assert.equal(ledger(dir)[id], "unknown");
  assert.ok(!fs.existsSync(path.join(dir, `${id}.msg.taken`)), "the claimed copy is gone");
  // The same message offered again is never submitted.
  put(dir, "maybe ran", { id });
  assert.deepEqual(inbox.scan(), [{ id, status: "rejected" }]);
  assert.equal(readJson(path.join(dir, `${id}.rejected.json`)).reason, "this message ID was already delivered");
  assert.deepEqual(submitted, []);
});

test("a submit that throws is acknowledged as unknown, never retried", () => {
  const { dir } = tempInbox();
  const { inbox } = manual(dir, () => "idle", { submit: () => { throw new Error("refused"); } });
  const id = put(dir, "lost?");
  assert.deepEqual(inbox.scan(), [{ id, status: "unknown" }]);
  assert.equal(readJson(path.join(dir, `${id}.ack.json`)).status, "unknown");
  assert.equal(ledger(dir)[id], "unknown");
});

test("the inbox directory must be this user's own, owner-only directory", () => {
  const { root, dir } = tempInbox();
  fs.chmodSync(dir, 0o755);
  assert.equal(prepareInbox(dir, uid), "");
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700, "a loose mode is tightened");
  const link = path.join(root, "linked.pi-inbox");
  fs.symlinkSync(dir, link);
  assert.equal(prepareInbox(link, uid), "the inbox is not a directory");
  assert.equal(prepareInbox(dir, uid + 1), "the inbox belongs to another user");
  assert.equal(prepareInbox(path.join(root, "other"), uid), "the inbox path is not a Nogging Pi inbox");
  const fresh = path.join(root, "fresh.pi-inbox");
  assert.equal(prepareInbox(fresh, uid), "");
  assert.equal(fs.statSync(fresh).mode & 0o777, 0o700);
});

test("the readiness marker names this process, its start time and the Pi session", () => {
  const { dir } = tempInbox();
  writeReadyMarker(dir, { getSessionId: () => "sid-1", getSessionFile: () => "/s/sid-1.jsonl" });
  const marker = readJson(path.join(dir, "ready.json"));
  assert.equal(marker.protocol, INBOX_PROTOCOL);
  assert.equal(marker.pid, process.pid);
  const stat = fs.readFileSync("/proc/self/stat", "utf8");
  assert.equal(marker.start_time, stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\s+/)[19]);
  assert.equal(marker.pi_session_id, "sid-1");
  assert.equal(marker.session_file, "/s/sid-1.jsonl");
  assert.ok(Date.parse(marker.written_at) > 0);
  assert.equal(fs.statSync(path.join(dir, "ready.json")).mode & 0o777, 0o600);
  // Another process's marker is not this process's to remove.
  fs.writeFileSync(path.join(dir, "ready.json"), JSON.stringify({ ...marker, pid: process.pid + 1 }), { mode: 0o600 });
  removeReadyMarker(dir);
  assert.ok(fs.existsSync(path.join(dir, "ready.json")));
});

// --- through the extension's default export ---------------------------------

function fakePi() {
  const handlers = new Map();
  const sent = [];
  return {
    sent,
    handlers,
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    sendUserMessage(text, options) {
      sent.push({ text, options });
    },
    async fire(event, payload = {}, ctx = {}) {
      for (const fn of handlers.get(event) ?? []) await fn({ type: event, ...payload }, ctx);
    },
  };
}

const TUI = (sid = "sid-1", idle = true) => ({
  mode: "tui",
  hasUI: true,
  isIdle: () => idle,
  sessionManager: { getSessionId: () => sid, getSessionFile: () => `/s/${sid}.jsonl`, getBranch: () => [] },
});

function withEnv(env, fn) {
  const saved = {};
  for (const key of ["NOGG_SESSION_NAME", "NOGG_SESSION_AGENT", "NOGG_SESSION_ROOT", "NOGG_PI_INBOX"]) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, env);
  return Promise.resolve(fn()).finally(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

async function until(check, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
}

test("inert without NOGG_SESSION_NAME", async () => {
  const { root, dir } = tempInbox();
  fs.rmdirSync(dir);
  await withEnv({ NOGG_PI_INBOX: dir, NOGG_SESSION_AGENT: "pi" }, async () => {
    const pi = fakePi();
    mod.default(pi);
    assert.equal(pi.handlers.size, 0, "no handler is registered");
    assert.ok(!fs.existsSync(dir), "no inbox is created");
  });
  fs.rmSync(root, { recursive: true, force: true });
});

test("the readiness marker is written on start and removed on quit, kept across a reload", async () => {
  const { dir } = tempInbox();
  await withEnv({ NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_AGENT: "pi", NOGG_PI_INBOX: dir }, async () => {
    const pi = fakePi();
    mod.default(pi);
    await pi.fire("session_start", { reason: "startup" }, { ...TUI(), mode: "print", hasUI: false });
    assert.ok(!fs.existsSync(path.join(dir, "ready.json")), "a non-interactive Pi writes no marker");
    await pi.fire("session_start", { reason: "startup" }, TUI("sid-1"));
    assert.equal(readJson(path.join(dir, "ready.json")).pi_session_id, "sid-1");
    await pi.fire("session_shutdown", { reason: "reload" });
    assert.ok(fs.existsSync(path.join(dir, "ready.json")), "a reload keeps the marker");
    await pi.fire("session_start", { reason: "reload" }, TUI("sid-1"));
    await pi.fire("session_shutdown", { reason: "quit" });
    assert.ok(!fs.existsSync(path.join(dir, "ready.json")), "quitting removes it");
  });
});

test("a message reaches Pi through the watched inbox, as a follow-up option", async () => {
  const { dir } = tempInbox();
  await withEnv({ NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_AGENT: "pi", NOGG_PI_INBOX: dir }, async () => {
    const pi = fakePi();
    mod.default(pi);
    await pi.fire("session_start", { reason: "startup" }, TUI());
    const id = put(dir, "hello pi");
    await until(() => fs.existsSync(path.join(dir, `${id}.ack.json`)));
    assert.deepEqual(pi.sent, [{ text: "hello pi", options: { deliverAs: "followUp" } }]);
    assert.equal(readJson(path.join(dir, `${id}.ack.json`)).status, "started");
    // A run is now pending: the next message waits until Pi reports it, then queues.
    const next = put(dir, "and then");
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(fs.existsSync(path.join(dir, `${next}.msg.json`)));
    await pi.fire("agent_start");
    await until(() => fs.existsSync(path.join(dir, `${next}.ack.json`)), 4000);
    assert.equal(readJson(path.join(dir, `${next}.ack.json`)).status, "queued");
    await pi.fire("session_shutdown", { reason: "quit" });
  });
});

test("After a reload there is one watcher", async () => {
  const { dir } = tempInbox();
  const realFs = (await import("node:module")).createRequire(import.meta.url)("node:fs");
  const realWatch = realFs.watch;
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  const watchers = new Set();
  const timers = new Set();
  realFs.watch = (...args) => {
    const watcher = realWatch(...args);
    watchers.add(watcher);
    const close = watcher.close.bind(watcher);
    watcher.close = () => { watchers.delete(watcher); close(); };
    return watcher;
  };
  syncBuiltinESMExports();
  globalThis.setInterval = (fn, ms) => { const t = realSetInterval(fn, ms); timers.add(t); return t; };
  globalThis.clearInterval = (t) => { timers.delete(t); realClearInterval(t); };
  try {
    await withEnv({ NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_AGENT: "pi", NOGG_PI_INBOX: dir }, async () => {
      const before = fakePi();
      mod.default(before);
      await before.fire("session_start", { reason: "startup" }, TUI());
      await before.fire("session_start", { reason: "new" }, TUI("sid-2"));
      assert.equal(watchers.size, 1, "a second start in one runtime keeps one watcher");
      assert.equal(timers.size, 1);
      // /reload: the old runtime shuts down, then a new runtime loads and starts.
      await before.fire("session_shutdown", { reason: "reload" });
      assert.equal(watchers.size, 0, "shutdown closes the watcher");
      assert.equal(timers.size, 0, "shutdown stops the poll");
      await before.fire("session_shutdown", { reason: "reload" });
      const after = fakePi();
      mod.default(after);
      assert.ok(after.handlers.has("session_start"), "the new runtime registers again");
      await after.fire("session_start", { reason: "reload" }, TUI("sid-2"));
      assert.equal(watchers.size, 1);
      assert.equal(timers.size, 1);
      const id = put(dir, "after reload");
      await until(() => fs.existsSync(path.join(dir, `${id}.ack.json`)));
      assert.equal(after.sent.length, 1);
      assert.equal(before.sent.length, 0, "the old runtime delivers nothing");
      await after.fire("session_shutdown", { reason: "quit" });
      assert.equal(watchers.size, 0);
      assert.equal(timers.size, 0);
    });
  } finally {
    realFs.watch = realWatch;
    syncBuiltinESMExports();
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
  }
});
