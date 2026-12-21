// TASK-AKJ-001 (small, pure): the shared chat-send fixture run through the Console's checks; the
// Python side (scripts/lib/console_chat_send_contract_test.py) must give the same verdicts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSendBody } from '../server/chat-send.js';
import { IMAGE_ID, IMAGE_MAX_BYTES, IMAGES_PER_MESSAGE } from '../server/chat-images.js';
import { IDEMPOTENCY_KEY, SESSION_NAME } from '../server/action-body.js';
import { CHAT_TEXT_MAX_BYTES } from '../web/chat-text-rules.js';
import { IMAGE_LINE } from '../web/chat-markdown.js';
import { REPO_DIR } from './helpers/root.js';

const FIXTURE = JSON.parse(readFileSync(join(REPO_DIR, 'scripts/fixtures/chat-send-contract/cases.json'), 'utf8'));
const KEY = FIXTURE.fields.idempotency_key.accepted[0];
const accepted = (over) => parseSendBody(Buffer.from(JSON.stringify({
  idempotency_key: KEY, text: 'hello', confirmed: true, agent: 'claude', conversation: 'conv-1', ...over,
}))).ok;
// The session is not a body field on the Console: it is checked by its pattern.
const CHECK = {
  session: (v) => SESSION_NAME.test(v),
  conversation: (v) => accepted({ conversation: v }),
  idempotency_key: (v) => accepted({ idempotency_key: v }) && IDEMPOTENCY_KEY.test(v),
  image_id: (v) => accepted({ images: [v] }) && IMAGE_ID.test(v),
};

test('the shared limits match the Console constants', () => {
  assert.deepEqual([CHAT_TEXT_MAX_BYTES, IMAGE_MAX_BYTES, IMAGES_PER_MESSAGE],
    [FIXTURE.limits.text_max_bytes, FIXTURE.limits.image_max_bytes, FIXTURE.limits.images_per_message]);
});

test('the shared id shapes give the same verdicts', () => {
  for (const [name, cases] of Object.entries(FIXTURE.fields)) {
    for (const v of cases.accepted) assert.equal(CHECK[name](v), true, `${name} ${JSON.stringify(v)}`);
    for (const v of cases.refused) assert.equal(CHECK[name](v), false, `${name} ${JSON.stringify(v)}`);
  }
});

test('the shared texts give the same verdicts', () => {
  for (const c of FIXTURE.texts) assert.equal(accepted({ text: c.text }), c.accepted, JSON.stringify(c.text.slice(0, 20)));
});

test('the shared image line is the one the Console reads', () => {
  const match = IMAGE_LINE.exec(FIXTURE.image_line.line);
  assert.equal(match?.[1], FIXTURE.image_line.path);
});
