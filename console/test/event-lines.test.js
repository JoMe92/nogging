// The shared newline-delimited JSON reader of the watch and planner streams (TASK-AJQ-001).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StringDecoder } from 'node:string_decoder';
import { createEventLines } from '../server/event-lines.js';

function reader({ maxLineBytes = 64, accept = () => true, stopAfter = null } = {}) {
  const seen = { events: [], failures: [] };
  let stopped = false;
  const lines = createEventLines({
    maxLineBytes,
    stopped: () => stopped,
    accept: (event) => {
      if (accept(event)) return true;
      seen.failures.push('refused');
      stopped = true;
      return false;
    },
    deliver: (event) => {
      seen.events.push(event);
      if (stopAfter && stopAfter(event)) { stopped = true; return true; }
      return false;
    },
    badJson: () => { seen.failures.push('bad_json'); stopped = true; },
    tooLong: () => { seen.failures.push('too_long'); stopped = true; },
  });
  return { lines, seen, stop: () => { stopped = true; } };
}

test('fragmented UTF-8 JSON across chunks and several lines in one chunk arrive in order', () => {
  const { lines, seen } = reader();
  const decoder = new StringDecoder('utf8');
  const bytes = Buffer.from('{"a":"ä€😀"}\n{"b":1}\n{"c":2}\n');
  for (const byte of bytes) lines.push(decoder.write(Buffer.from([byte])));
  assert.deepEqual(seen.events, [{ a: 'ä€😀' }, { b: 1 }, { c: 2 }]);
  assert.deepEqual(seen.failures, []);
});

test('blank and whitespace-only lines are skipped; an unfinished line waits', () => {
  const { lines, seen } = reader();
  lines.push('\n  \n{"a":1}\n\t\n{"b"');
  assert.deepEqual(seen.events, [{ a: 1 }]);
  lines.push(':2}\n');
  assert.deepEqual(seen.events, [{ a: 1 }, { b: 2 }]);
});

test('a malformed line stops delivery, later lines in the same chunk are dropped', () => {
  const { lines, seen } = reader();
  lines.push('{"a":1}\nnot json\n{"b":2}\n');
  assert.deepEqual(seen.events, [{ a: 1 }]);
  assert.deepEqual(seen.failures, ['bad_json']);
  lines.push('{"c":3}\n');
  assert.deepEqual(seen.events, [{ a: 1 }]);
});

test('a refused record is not delivered and stops reading', () => {
  const { lines, seen } = reader({ accept: (event) => event?.ok === true });
  lines.push('{"ok":true}\nnull\n{"ok":true}\n');
  assert.deepEqual(seen.events, [{ ok: true }]);
  assert.deepEqual(seen.failures, ['refused']);
});

test('the byte limit counts only the unfinished rest, after complete lines', () => {
  const { lines, seen } = reader({ maxLineBytes: 16 });
  lines.push(`{"a":"${'x'.repeat(40)}"}\n{"b"`);
  assert.equal(seen.events.length, 1);
  assert.deepEqual(seen.failures, []);
  lines.push('x'.repeat(4) + 'é'.repeat(6)); // 5 + 4 + 12 bytes, but only 15 characters
  assert.deepEqual(seen.failures, ['too_long']);
});

test('deliver returning true ends reading, and a stopped consumer ignores further text', () => {
  const { lines, seen } = reader({ stopAfter: (event) => event.event === 'done' });
  lines.push('{"event":"a"}\n{"event":"done"}\n{"event":"late"}\n');
  assert.deepEqual(seen.events.map((e) => e.event), ['a', 'done']);
  lines.push('{"event":"later"}\n');
  assert.equal(seen.events.length, 2);
});

test('clear drops an unfinished line', () => {
  const { lines, seen } = reader();
  lines.push('{"a":');
  lines.clear();
  lines.push('{"b":1}\n');
  assert.deepEqual(seen.events, [{ b: 1 }]);
});
