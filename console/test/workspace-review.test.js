// TASK-NCW-029: keep review evidence bounded and separate from the human verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deferReviewRequest, reviewCandidates, reviewEvidence } from '../web/workspace-review.js';
import { readReviews } from '../web/views/reviews.js';

const SHA = 'a'.repeat(64);
const ticket = (extra = {}) => ({ kind: 'ticket', id: 'SPEC-a1', stage: 'review', status: 'open', change: 'example',
  plan: { change: 'example', plan_commit: 'c'.repeat(40), release: { plan_commit: 'a'.repeat(40) },
    comparison: { plan_commit: 'c'.repeat(40), released_commit: 'a'.repeat(40), status: 'changed', paths: ['spec.md'] } },
  review: { rounds: [{ round: 1, verdict: 'rejected', plan_commit: 'b'.repeat(40), rework: ['SPEC-r1'], return_path: 'leads', reason: 'Wrong behavior' }] },
  results: { beads: [{ bead_id: 'SPEC-b1', summary: 'Implemented the criterion.', pr: { number: 42, state: 'open', ci: 'passing' },
    screenshots: [{ sha256: SHA, type: 'image/png' }], checks: { technical: { stages: [{ stage: 'commit', status: 'stale', reason: 'changed file', changed_files: ['src/a.js'] }],
      scenarios: ['Criterion one'] }, handoff: { complete: true }, decision: { reason: 'CI passed; no verdict yet' } } }] }, ...extra });

test('review candidates include only open human tickets at review and stay bounded', () => {
  const rows = reviewCandidates([
    { id: 'SPEC-a1', kind: 'ticket', status: 'open', stage: 'review', updated_at: '2026-12-01' },
    { id: 'SPEC-a2', kind: 'ticket', status: 'open', stage: 'in-work' },
    { id: 'SPEC-a3', kind: 'ticket', status: 'closed', stage: 'review' },
    { id: 'SPEC-b1', kind: 'task', status: 'open', stage: 'review' },
  ]);
  assert.deepEqual(rows.map((row) => row.id), ['SPEC-a1']);
  assert.deepEqual(reviewCandidates([{ id: '../bad', kind: 'ticket', status: 'open', stage: 'review' }]), []);
  assert.equal(reviewCandidates(Array.from({ length: 60 }, (_, i) => ({ id: `SPEC-${i}`, kind: 'ticket', status: 'open', stage: 'review' }))).length, 20);
});

test('deferring a review uses the existing confirmed ticket.move path and refuses stale tickets', () => {
  const request = deferReviewRequest({ id: 'SPEC-a1', kind: 'ticket', status: 'open', stage: 'review', plan: { change: 'example' } });
  assert.deepEqual(request, { name: 'ticket.move', ticket: 'SPEC-a1', fields: { to: 'deferred' }, confirm: true,
    title: 'Prüfung für SPEC-a1 zurückstellen?', lines: ['Änderung: example.', 'Das Ticket wird zurückgestellt. Es wird kein Urteil festgehalten und Arbeit oder Bericht bleiben unverändert.'] });
  assert.equal(deferReviewRequest({ id: 'SPEC-a1', kind: 'ticket', status: 'closed', stage: 'review' }), null);
  assert.equal(deferReviewRequest({ id: 'SPEC-a1', kind: 'task', status: 'open', stage: 'review' }), null);
});

test('review evidence keeps CI, test proof, gaps, original revision and rejection history distinct', () => {
  const model = reviewEvidence(ticket());
  assert.equal(model.change, 'example');
  assert.equal(model.originalRevision, 'c'.repeat(40));
  assert.equal(model.releasedRevision, 'a'.repeat(40));
  assert.equal(model.beads[0].pr.ci, 'passing');
  assert.deepEqual(model.beads[0].stages[0], { stage: 'commit', status: 'veraltet', reason: 'changed file', changedFiles: ['src/a.js'] });
  assert.deepEqual(model.gaps, ['1 erforderliche Teststufe ist derzeit nicht belegt.', 'Der Plan hat sich geändert oder der Vergleich ist nicht verfügbar; prüfe vor dem Urteil die aktuellen Anforderungen.']);
  assert.equal(model.rounds[0].verdict, 'rejected');
  assert.equal(model.rounds[0].rework[0], 'SPEC-r1');
  assert.equal(model.rounds[0].returnPath, 'leads');
  assert.equal(model.rounds[0].reason, 'Wrong behavior');
});

test('partial and hostile review evidence remains explicit and cannot supply an unsafe image', () => {
  const model = reviewEvidence({ plan: { plan_commit: 'bad' }, results: { beads: [{ bead_id: 'SPEC-x', summary: '<img onerror=x>',
    screenshots: [{ sha256: '../etc/passwd', type: 'image/svg+xml' }], checks: { technical: { stages: [{ stage: 'commit', status: 'green', reason: '<b>unknown</b>' }] } } }] } });
  assert.deepEqual(model.beads[0].screenshots, []);
  assert.equal(model.beads[0].summary, '<img onerror=x>');
  assert.deepEqual(model.beads[0].stages[0], { stage: 'commit', status: 'unknown', reason: '<b>unknown</b>', changedFiles: [] });
  assert.ok(model.gaps.includes('1 erforderliche Teststufe ist derzeit nicht belegt.'));
  assert.ok(model.gaps.includes('Keine Screenshot-Nachweise für SPEC-x.'));
  assert.equal(reviewEvidence({}).gaps[0], 'Keine Nachweise zur konkreten Umsetzung verfügbar.');
});

test('criterion references stay revision-specific, bounded, and separate from the owner verdict', () => {
  const model = reviewEvidence(ticket({ review: { rounds: [{ round: 2, verdict: 'accepted', plan_commit: 'a'.repeat(40) }] },
    results: { approved_revision: 'a'.repeat(40),
    criteria: [
      { id: 'specs/search/spec.md#empty--no-results', requirement: 'Empty search', title: 'No results', status: 'current',
        reason: 'Passing evidence names this approved revision.', evidence: [{ bead_id: 'SPEC-b1', tested_revision: 'a'.repeat(40),
          result: 'passed', source: 'summary', age_seconds: 3600 }] },
      { id: 'specs/search/spec.md#empty--typed', requirement: 'Empty search', title: 'Typed query', status: 'absent',
        reason: 'No evidence explicitly references this criterion.', evidence: [] },
    ], beads: [] } }));
  assert.equal(model.criteriaAvailable, true);
  assert.equal(model.approvedRevision, 'a'.repeat(40));
  assert.deepEqual(model.criteria.map((item) => item.status), ['current', 'absent']);
  assert.equal(model.criteria[0].evidence[0].source, 'summary');
  assert.equal(model.criteria[0].evidence[0].ageSeconds, 3600);
  assert.ok(model.gaps.some((gap) => gap.includes('1 freigegebene Kriterien')));
  assert.equal(model.rounds[0].verdict, 'accepted', 'the verdict remains its own fact with one criterion still absent');
  assert.equal(reviewEvidence({ results: { beads: [] } }).criteriaAvailable, false);
});

test('the Reviews reader loads only current review tickets and caps detail requests', async () => {
  const requests = [];
  const read = async (path) => {
    requests.push(path);
    if (path === '/api/v1/tickets') return { body: { fetched_at: '2026-12-13T10:00:00Z', data: { tickets: [
      ...Array.from({ length: 25 }, (_, i) => ({ id: `SPEC-${i}`, kind: 'ticket', status: 'open', stage: 'review' })),
      { id: 'SPEC-not-review', kind: 'ticket', status: 'open', stage: 'in-work' },
    ] } } };
    return { body: { data: { ...ticket({ id: path.split('/').at(-1), stage: path.endsWith('SPEC-24') ? 'rejected' : 'review' }) } } };
  };
  const result = await readReviews(read);
  assert.equal(requests.length, 21, 'one board read and at most twenty detail reads');
  assert.equal(result.tickets.length, 19, 'a ticket that left review after the board read is excluded');
  assert.equal(result.omitted, 5);
  assert.equal(result.fetchedAt, '2026-12-13T10:00:00Z');
});

// TASK-CAX-005: each Bead of a review row links to its changes under the ticket.
test('a review row links each result Bead to its changes', async () => {
  const before = globalThis.document;
  const node = (tag, text = null) => ({ tag, text, attrs: {}, children: [], setAttribute(n, v) { this.attrs[n] = v; },
    addEventListener() {}, appendChild(c) { this.children.push(c); return c; }, append(...c) { this.children.push(...c); } });
  globalThis.document = { createElement: (tag) => node(tag), createTextNode: (text) => node('#text', text) };
  try {
    const { evidenceCard } = await import('../web/views/reviews.js');
    const shown = ticket();
    const found = [];
    const walk = (n) => { found.push(n); (n?.children ?? []).forEach(walk); };
    walk(evidenceCard(shown, reviewEvidence(shown)));
    const links = found.filter((n) => n.tag === 'a' && 'data-changes-link' in n.attrs);
    assert.deepEqual(links.map((n) => n.attrs.href), ['#/ticket/SPEC-a1/changes/SPEC-b1']);
    assert.equal(links[0].children[0].text, 'Änderungen ansehen');
  } finally {
    globalThis.document = before;
  }
});

// --- TASK-CST-002: the review card of a Wartet row ---------------------------------------------

const dom = await import('./helpers/fake-dom.js');
const { createReviewCard, createReviewSlots, CARD_ACTIONS } = await import('../web/review-card.js');
const { acceptFields, rejectFields } = await import('../web/ticket-review.js');
const { parseActionBody, BODY_RULES } = await import('../server/actions.js');

const reviewRead = () => {
  const shown = ticket({ results: { beads: [{ bead_id: 'SPEC-b1', pr: { number: 77, state: 'open', ci: 'passing', url: 'https://github.com/o/r/pull/77' },
    checks: { technical: { stages: [{ stage: 'commit', status: 'proven' }, { stage: 'bead', status: 'missing' }] }, handoff: { complete: true } } }] } });
  return { state: 'ok', ticket: shown, evidence: reviewEvidence(shown) };
};
const tap = async (node) => { for (const listener of node.listeners.click ?? []) await listener({ target: node }); };
const byClass = (root, name) => dom.find(root, (node) => dom.hasClass(node, name));
const typeNote = (card, text) => {
  const note = dom.find(card.node, (node) => node.tag === 'textarea');
  note.value = text;
  for (const listener of note.listeners.input ?? []) listener({});
};
const recorder = (ended = { state: 'done' }) => {
  const requests = [];
  return { requests, run: async (request) => { requests.push(request); return ended; } };
};

test('TASK-CST-002: the evidence at a glance: PR, CI and test proof without opening details', () => {
  const card = createReviewCard({ id: 'SPEC-a1', run: async () => ({}), randomUUID: () => 'k' });
  card.update(reviewRead());
  const text = dom.textOf(card.node);
  assert.match(text, /SPEC-b1: PR #77 · open · CI passing · Tests: 1 von 2 belegt/);
  assert.doesNotMatch(text, /[+−-]\d+ /, 'no line counts');
  assert.equal(byClass(card.node, 'review-card-check').attrs.href, '#/ticket/SPEC-a1/changes/SPEC-b1', 'Prüfen opens the changes');
  assert.match(text, /Zusammenführen: PR #77 auf GitHub, oder den Orchestrator fragen/);
});

test('TASK-CS2-006: the note and its one Zurückgeben button show at once; it posts one ticket.reject with {note}', async () => {
  const { requests, run } = recorder();
  const card = createReviewCard({ id: 'SPEC-a1', run, randomUUID: () => '0B1C2D3E-4F50-4A6B-8C7D-9E0F1A2B3C4D' });
  card.update(reviewRead());
  assert.ok(dom.find(card.node, (node) => node.tag === 'textarea'), 'the note shows without an opener');
  assert.equal(byClass(card.node, 'review-card-open'), null, 'no opener');
  const reject = byClass(card.node, 'review-card-reject');
  assert.equal(dom.textOf(reject), 'Zurückgeben');
  assert.equal(dom.findAll(card.node, (node) => node.attrs['data-action'] === 'ticket.reject').length, 1, 'one button');
  assert.equal(reject.hasAttribute('disabled'), true, 'an empty note keeps it disabled');
  await tap(reject);
  typeNote(card, 'bad \u0007');
  assert.equal(reject.hasAttribute('disabled'), true, 'a control character keeps it disabled');
  typeNote(card, 'x'.repeat(4097));
  assert.equal(reject.hasAttribute('disabled'), true, 'too long keeps it disabled');
  assert.equal(requests.length, 0, 'nothing posted');
  typeNote(card, 'Falsches Verhalten');
  assert.equal(reject.hasAttribute('disabled'), false);
  await tap(reject);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].name, 'ticket.reject');
  assert.equal(requests[0].ticket, 'SPEC-a1');
  assert.deepEqual(requests[0].fields, { note: 'Falsches Verhalten' }, 'the note only, no return path');
  assert.equal(requests[0].confirm, false, 'TASK-SNC-010: no native confirmation after the note');
  assert.equal(requests[0].title, undefined, 'no dialog title');
  assert.equal(dom.findAll(card.node, (node) => node.tag === 'a' && node.attrs.href === '#/ticket/SPEC-a1').length, 0,
    'after a reject the card adds no second link to the ticket');
  assert.match(dom.textOf(card.node), /nächsten Schritte stehen im Ticket/);
});

test('TASK-CST-002: a retried reject of the same note reuses its key', async () => {
  const { requests, run } = recorder({ state: 'error', code: 'network' });
  let minted = 0;
  const card = createReviewCard({ id: 'SPEC-a1', run, randomUUID: () => `0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4${(minted += 1) % 10}` });
  card.update(reviewRead());
  typeNote(card, 'Bitte nachbessern');
  await tap(byClass(card.node, 'review-card-reject'));
  await tap(byClass(card.node, 'review-card-reject'));
  assert.equal(requests.length, 2);
  assert.equal(requests[0].key, requests[1].key, 'the same note reuses its key');
  typeNote(card, 'Anderer Text');
  await tap(byClass(card.node, 'review-card-reject'));
  assert.notEqual(requests[2].key, requests[0].key, 'a new note gets a new key');
});

test('TASK-CST-002: every card action is ticket.accept or ticket.reject and its body equals the ticket page\'s for the same input', async () => {
  const { requests, run } = recorder({ state: 'cancelled' });
  const card = createReviewCard({ id: 'SPEC-a1', run, randomUUID: () => '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d' });
  card.update(reviewRead());
  await tap(byClass(card.node, 'review-card-accept'));
  typeNote(card, 'Notiz');
  await tap(byClass(card.node, 'review-card-reject'));
  assert.deepEqual(requests.map((r) => r.name), ['ticket.accept', 'ticket.reject']);
  assert.deepEqual(CARD_ACTIONS, ['ticket.accept', 'ticket.reject']);
  assert.deepEqual(requests[0].fields, acceptFields());
  assert.deepEqual(requests[1].fields, rejectFields('Notiz'));
  // The ticket page builds its bodies with the same builders.
  const page = ['ticket.js', 'ticket-release-review.js']
    .map((file) => readFileSync(new URL(`../web/views/${file}`, import.meta.url), 'utf8')).join('\n');
  assert.match(page, /acceptConfirmation\(shown\), acceptFields\(\)/);
  assert.match(page, /const fields = rejectFields\(note\);/);
  for (const request of requests) {
    assert.ok(Object.hasOwn(BODY_RULES, request.name));
    const body = Buffer.from(JSON.stringify({ ...request.fields, ticket: request.ticket, idempotency_key: '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d' }));
    assert.equal(parseActionBody(body, request.name).ok, true, `${request.name} passes the allow-list`);
  }
});

test('TASK-CST-002: the card offers no send-back, release or merge control', () => {
  const card = createReviewCard({ id: 'SPEC-a1', run: async () => ({}), randomUUID: () => 'k' });
  card.update(reviewRead());
  const actions = dom.findAll(card.node, (node) => node.attrs['data-action']).map((node) => node.attrs['data-action']);
  for (const action of actions) assert.ok(CARD_ACTIONS.includes(action), action);
  const text = dom.textOf(card.node);
  assert.doesNotMatch(text, /Planer|Leads|Freigeben|Release|Back to/);
  const buttons = dom.findAll(card.node, (node) => node.tag === 'button').map((node) => dom.textOf(node));
  assert.ok(!buttons.some((label) => /^Zusammenführen|^Merge/.test(label)), 'merging is only a hint');
  const source = readFileSync(new URL('../web/review-card.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /ticket\.(plan|rework|release|move)|rejectThenSendBack/);
});

test('TASK-CS2-006: without a reported Bead there is no Prüfen link back to the ticket', () => {
  const card = createReviewCard({ id: 'SPEC-a1', run: async () => ({}), randomUUID: () => 'k' });
  const shown = ticket({ results: { beads: [] } });
  card.update({ state: 'ok', ticket: shown, evidence: reviewEvidence(shown) });
  assert.equal(dom.findAll(card.node, (node) => node.tag === 'a' && /^#\/ticket\/SPEC-a1$/.test(node.attrs.href ?? '')).length, 0);
});

test('TASK-CST-002: Orchestrator fragen leaves a prefill and opens #/chat, posting nothing', async () => {
  const left = [];
  const went = [];
  const { requests, run } = recorder();
  const slots = createReviewSlots({ run, randomUUID: () => 'k', leave: (text) => left.push(text), go: (hash) => went.push(hash) });
  const node = slots.nodeFor('SPEC-a1', reviewRead());
  assert.equal(slots.nodeFor('SPEC-a1', reviewRead()), node, 'one card per ticket across repaints');
  await tap(byClass(node, 'review-card-ask'));
  assert.deepEqual(left, ['Bitte PR #77 (Ticket SPEC-a1) zusammenführen, wenn alles grün ist.']);
  assert.deepEqual(went, ['#/chat']);
  assert.equal(requests.length, 0);
});

test('TASK-SNC-010: accept still asks its confirmation, which says it signs nothing, before ticket.accept', async () => {
  const { requests, run } = recorder({ state: 'cancelled' });
  const card = createReviewCard({ id: 'SPEC-a1', run, randomUUID: () => '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d' });
  card.update(reviewRead());
  await tap(byClass(card.node, 'review-card-accept'));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].name, 'ticket.accept');
  assert.notEqual(requests[0].confirm, false, 'runAction asks first');
  assert.match(requests[0].lines.join(' '), /unterschreibt nicht/);
});
