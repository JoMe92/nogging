// TASK-NCW-029: keep review evidence bounded and separate from the human verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
