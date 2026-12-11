// Small tests of the Pi lifecycle extension's inbox (TASK-PIH-006, design
// Decisions 7, 14 and 16), run by scripts/pi-inbox.test.sh with Node's type
// stripping. A fake `pi` records `sendUserMessage`; the inbox is a temporary
// directory; no real Pi, model or network is involved.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";

const extension = process.env.PI_LIFECYCLE_EXTENSION;
const mod = await import(extension);
const { openInbox, prepareInbox, entryProblem, INBOX_MAX_BYTES } = mod;
const uid = process.getuid();
let seq = 0;

function tempInbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-inbox-"));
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
