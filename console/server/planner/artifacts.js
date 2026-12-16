// Owner-authored plan revisions beside a private planner chat (TASK-NCW-017).
// Revisions are immutable files; the small head is compare-and-swap protected by a chat lock.
import { createHash } from 'node:crypto';
import { cleanHidden } from '../../web/hidden-chars.js';
import { DraftRefused } from './drafts.js';
import { LOCK_STALE_MS, LOCK_WAIT_MS, OPAQUE_ID, PlannerUnavailable, newId, readDoc, withFileLock, writeDoc } from './store.js';
import { DIAGRAM_LIMITS, validateDiagramSection } from './diagrams.js';

export const PLAN_SECTIONS = Object.freeze([
  'goals', 'exclusions', 'users', 'options', 'decisions', 'risks', 'source_ids', 'acceptance_scenarios', 'dependency_proposals', 'diagrams',
]);
export const SECTION_MAX = 6000;
export const PLAN_MAX = 24000;
export const COMMENT_MAX = 1000;
export const REVISION_LIMIT = 100;
export const HEAD_MAX_BYTES = 48 * 1024;

export class ArtifactRefused extends DraftRefused {}
const clean = (value, max) => typeof value === 'string' ? [...cleanHidden(value, { keepNewline: true, keepTab: true, replace: ' ' }).trim()].slice(0, max).join('') : null;
const digest = (value) => createHash('sha256').update(value, 'utf8').digest('hex');

function sectionsOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !PLAN_SECTIONS.includes(key))) {
    throw new ArtifactRefused(400, 'bad_plan', 'plan sections must use the supported section names');
  }
  const sections = Object.fromEntries(PLAN_SECTIONS.map((key) => [key, '']));
  let total = 0;
  for (const [key, text] of Object.entries(value)) {
    const sectionMax = key === 'diagrams' ? DIAGRAM_LIMITS.bytes : SECTION_MAX;
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > sectionMax) {
      throw new ArtifactRefused(400, 'bad_plan', `the ${key} section is text of at most ${sectionMax} bytes`);
    }
    total += Buffer.byteLength(text, 'utf8');
    sections[key] = cleanHidden(text, { keepNewline: true, keepTab: true, replace: ' ' });
  }
  try {
    sections.diagrams = validateDiagramSection(sections.diagrams);
  } catch (error) {
    throw new ArtifactRefused(400, 'bad_plan', error.message);
  }
  if (total > PLAN_MAX) throw new ArtifactRefused(400, 'bad_plan', `a plan is at most ${PLAN_MAX} bytes`);
  return sections;
}

export function validCommentAnchor(text, quote, start, end) {
  return typeof text === 'string' && typeof quote === 'string' && quote.length > 0
    && Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start
    && text.slice(start, end) === quote;
}

export function createPlanArtifacts(state, drafts, { now = Date.now, evidenceIds = () => null } = {}) {
  const stamp = () => new Date(now()).toISOString();
  const refuse = (status, code, message, extra = {}) => { throw new ArtifactRefused(status, code, message, extra); };

  function check(owner, id) {
    if (!OPAQUE_ID.test(id ?? '')) refuse(400, 'bad_draft', 'not a draft id');
    drafts.get(owner, id);
  }
  function readHead(owner, id) {
    const doc = readDoc(state.path('owners', owner, 'plans', id, 'head.json'));
    if (doc && (doc.owner !== owner || doc.draft !== id || !Array.isArray(doc.revisions) || !Array.isArray(doc.proposals))) {
      throw new PlannerUnavailable('state_corrupt', 'a plan record names another owner or draft');
    }
    return doc ?? { owner, draft: id, version: 0, current: null, revisions: [], proposals: [], updated_at: stamp() };
  }
  const revisionPath = (owner, id, revision) => state.path('owners', owner, 'plans', id, 'revisions', `${revision}.json`);
  function readRevision(owner, id, revision) {
    if (!OPAQUE_ID.test(revision ?? '')) refuse(400, 'bad_revision', 'not a plan revision id');
    const doc = readDoc(revisionPath(owner, id, revision));
    if (!doc || doc.id !== revision || doc.owner !== owner || doc.draft !== id) refuse(404, 'unknown_revision', 'that plan revision is not available');
    let sections;
    try { sections = sectionsOf(doc.sections); } catch { throw new PlannerUnavailable('state_corrupt', 'a plan revision has invalid sections'); }
    if (doc.digest !== digest(JSON.stringify(sections)) || !['manual', 'suggestion', 'restore'].includes(doc.reason)
      || (doc.parent !== null && !OPAQUE_ID.test(doc.parent ?? ''))) {
      throw new PlannerUnavailable('state_corrupt', 'a plan revision failed its integrity check');
    }
    return doc;
  }
  function mutate(owner, id, version, fn, { allowStale = false } = {}) {
    check(owner, id);
    if (!Number.isInteger(version) || version < 0) refuse(400, 'bad_request', 'a plan change names the version it was made against');
    state.ensure('owners', owner, 'plans', id, 'revisions');
    const lock = state.path('owners', owner, 'plans', `${id}.lock`);
    try {
      return withFileLock(lock, () => {
        const head = readHead(owner, id);
        if (!Number.isInteger(version) || (allowStale ? version > head.version : version !== head.version)) {
          refuse(409, 'stale_version', 'the plan changed on another device; reload it first', { plan: view(owner, id, head) });
        }
        fn(head);
        if (Buffer.byteLength(JSON.stringify(head), 'utf8') > HEAD_MAX_BYTES) refuse(409, 'plan_full', 'this plan has reached its saved suggestion limit; reject suggestions you no longer need');
        head.version += 1;
        head.updated_at = stamp();
        writeDoc(state.path('owners', owner, 'plans', id, 'head.json'), head);
        return view(owner, id, head);
      }, { waitMs: LOCK_WAIT_MS, staleMs: LOCK_STALE_MS });
    } catch (error) {
      if (error instanceof PlannerUnavailable && error.code === 'busy') refuse(409, 'busy', 'this plan is being changed on another device; try again');
      throw error;
    }
  }
  function makeRevision(owner, id, head, sections, parent, reason = 'edit') {
    if (head.revisions.length >= REVISION_LIMIT) refuse(409, 'revision_limit', `a plan keeps at most ${REVISION_LIMIT} revisions`);
    checkEvidence(owner, id, sections);
    const rev = { id: newId(), owner, draft: id, parent, reason, sections, digest: digest(JSON.stringify(sections)), created_at: stamp() };
    writeDoc(revisionPath(owner, id, rev.id), rev);
    head.current = rev.id;
    head.revisions.push(rev.id);
  }
  function view(owner, id, head = readHead(owner, id)) {
    const current = head.current ? readRevision(owner, id, head.current) : null;
    return { draft: id, version: head.version, current: current ? { ...current } : null,
      revisions: head.revisions.map((rid) => { const r = readRevision(owner, id, rid); return { id: r.id, parent: r.parent, reason: r.reason, digest: r.digest, created_at: r.created_at }; }),
      proposals: head.proposals.map((p) => ({ ...p, sections: { ...p.sections }, changes: [...p.changes] })),
      comments: commentsOf(owner, id), updated_at: head.updated_at };
  }
  function commentsOf(owner, id) {
    const doc = readDoc(state.path('owners', owner, 'plans', id, 'comments.json'));
    if (!doc) return [];
    if (doc.owner !== owner || doc.draft !== id || !Array.isArray(doc.comments)) throw new PlannerUnavailable('state_corrupt', 'a plan comment record names another owner or draft');
    return doc.comments;
  }
  function proposal(head, proposalId) {
    const p = head.proposals.find((item) => item.id === proposalId);
    if (!p) refuse(404, 'unknown_proposal', 'that plan suggestion is not available');
    return p;
  }
  function checkEvidence(owner, id, sections) {
    const known = evidenceIds(owner, id);
    if (!known) return;
    for (const source of sections.source_ids.split(/[\s,]+/).filter(Boolean)) {
      if (!OPAQUE_ID.test(source) || !known.has(source)) {
        refuse(409, 'missing_evidence', 'a source ID is missing from this draft\'s Sources; attach it again before saving the plan', { source });
      }
    }
  }

  return {
    get(owner, id) { check(owner, id); return view(owner, id); },
    edit(owner, id, { version, sections }) {
      const cleanSections = sectionsOf(sections);
      return mutate(owner, id, version, (head) => makeRevision(owner, id, head, cleanSections, head.current, 'manual'));
    },
    /** Keep a model suggestion separate until each changed section is accepted against its base. */
    propose(owner, id, { version, base_revision: baseRevision, sections }) {
      const next = sectionsOf(sections);
      if (baseRevision !== null && !OPAQUE_ID.test(baseRevision ?? '')) refuse(400, 'bad_revision', 'not a plan revision id');
      return mutate(owner, id, version, (head) => {
        if (baseRevision !== null && !head.revisions.includes(baseRevision)) refuse(404, 'unknown_revision', 'the suggestion base is not a revision of this plan');
        const before = baseRevision ? readRevision(owner, id, baseRevision).sections : sectionsOf({});
        const changes = PLAN_SECTIONS.filter((key) => next[key] !== before[key]);
        if (!changes.length) refuse(400, 'empty_suggestion', 'the suggestion does not change a plan section');
        const p = { id: newId(), base_revision: baseRevision, base_sections: before, sections: next, changes, created_at: stamp() };
        head.proposals = [...head.proposals, p].slice(-20);
      }, { allowStale: true });
    },
    accept(owner, id, { version, proposal: proposalId, section }) {
      return mutate(owner, id, version, (head) => {
        const p = proposal(head, proposalId);
        if (!PLAN_SECTIONS.includes(section) || !p.changes.includes(section)) refuse(400, 'bad_section', 'choose a changed section from this suggestion');
        const current = head.current ? readRevision(owner, id, head.current).sections : sectionsOf({});
        if (current[section] !== p.base_sections[section]) refuse(409, 'rebase_conflict', 'this section changed after the suggestion was made; review both versions before editing', { section, current: current[section], suggested: p.sections[section], base: p.base_sections[section] });
        const next = { ...current, [section]: p.sections[section] };
        checkEvidence(owner, id, next);
        makeRevision(owner, id, head, next, head.current, 'suggestion');
        p.changes = p.changes.filter((key) => key !== section);
        if (!p.changes.length) head.proposals = head.proposals.filter((item) => item.id !== p.id);
      });
    },
    reject(owner, id, { version, proposal: proposalId, section = null }) {
      return mutate(owner, id, version, (head) => {
        const p = proposal(head, proposalId);
        if (section === null) head.proposals = head.proposals.filter((item) => item.id !== p.id);
        else {
          if (!p.changes.includes(section)) refuse(400, 'bad_section', 'choose a changed section from this suggestion');
          p.changes = p.changes.filter((key) => key !== section);
          if (!p.changes.length) head.proposals = head.proposals.filter((item) => item.id !== p.id);
        }
      });
    },
    comment(owner, id, { version, revision, section, start, end, quote, text }) {
      const cleanText = clean(text, COMMENT_MAX);
      if (!cleanText) refuse(400, 'bad_comment', 'a comment has text');
      if (!PLAN_SECTIONS.includes(section)) refuse(400, 'bad_section', 'choose a plan section');
      return mutate(owner, id, version, (head) => {
        const rev = readRevision(owner, id, revision);
        if (!validCommentAnchor(rev.sections[section], quote, start, end)) refuse(409, 'comment_anchor_missing', 'that text is no longer at this comment anchor');
        const file = state.path('owners', owner, 'plans', id, 'comments.json');
        const comments = commentsOf(owner, id);
        if (comments.length >= 40) refuse(409, 'comment_limit', 'this plan has reached its comment limit');
        comments.push({ id: newId(), revision, section, start, end, quote, text: cleanText, created_at: stamp() });
        writeDoc(file, { owner, draft: id, comments });
      });
    },
    compare(owner, id, left, right) {
      check(owner, id);
      const a = readRevision(owner, id, left); const b = readRevision(owner, id, right);
      return { from: left, to: right, sections: PLAN_SECTIONS.filter((key) => a.sections[key] !== b.sections[key])
        .map((key) => ({ section: key, before: a.sections[key], after: b.sections[key] })) };
    },
    restore(owner, id, { version, revision }) {
      return mutate(owner, id, version, (head) => {
        const source = readRevision(owner, id, revision);
        makeRevision(owner, id, head, { ...source.sections }, head.current, 'restore');
      });
    },
  };
}
