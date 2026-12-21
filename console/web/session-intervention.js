// Bounded owner controls on one live Lead (console-product-workspace TASK-NCW-025).
// Text always goes through the named, confirmed action; this view has no terminal or key-input path.
import { el, clear } from './dom.js';
import { button, field, notice, setBusy, setField, textarea } from './components.js';
import { hasHidden } from './hidden-chars.js';
import { message as t } from './messages.js';
import { BEAD_ID as BEAD } from './bead-id.js';

export const GUIDANCE_BYTES = 2048;
export const ACTION = 'session.intervene';
const bytes = (text) => new TextEncoder().encode(text).length;

export const REASONS = Object.freeze({
  unknown_session: t('intervene.reason.unknown_session'),
  ended: t('intervene.reason.ended'),
  not_lead: t('intervene.reason.not_lead'),
  unknown_task: t('intervene.reason.unknown_task'),
  unknown_ownership: t('intervene.reason.unknown_ownership'),
  unsupported_transport: t('intervene.reason.unsupported_transport'),
  worktree_unknown: t('intervene.reason.worktree_unknown'),
});
const TASK = /^TASK-[A-Z0-9-]{1,40}$/;

export function interventionModel(data) {
  const tree = data?.worktree && ['clean', 'dirty', 'unknown'].includes(data.worktree.state) ? data.worktree : {};
  return {
    session: typeof data?.session === 'string' ? data.session : '',
    instance: typeof data?.instance === 'string' ? data.instance : '',
    bead: typeof data?.bead === 'string' ? data.bead : null,
    task: typeof data?.task === 'string' ? data.task : null,
    active: data?.active === true,
    reason: data?.active === true ? null : (REASONS[data?.reason] ?? REASONS.unknown_ownership),
    worktree: { state: tree.state ?? 'unknown', paths: Array.isArray(tree.paths) ? tree.paths.slice(0, 30) : [],
      fingerprint: typeof tree.fingerprint === 'string' ? tree.fingerprint : null },
  };
}

export function checkGuidance(model, text) {
  text = typeof text === 'string' ? text : '';
  if (!model.active) return { ok: false, problem: model.reason };
  if (!text.trim()) return { ok: false, problem: t('intervene.empty') };
  if (bytes(text) > GUIDANCE_BYTES) return { ok: false, problem: t('intervene.tooLong', { max: GUIDANCE_BYTES }) };
  if (hasHidden(text)) return { ok: false, problem: t('intervene.hidden') };
  return { ok: true, text: text.trim() };
}

export function guidanceConfirmation(model, text) {
  return {
    title: t('intervene.guideTitle'),
    target: { session: model.session, instance: model.instance, bead: model.bead, task: model.task, text },
    lines: [
      t('answer.confirmWorker', { session: model.session, instance: model.instance }),
      t('answer.confirmTask', { task: model.task, bead: model.bead }),
      t('intervene.guidanceLine', { text }),
      t('intervene.guideOnce'),
    ],
    ask: t('intervene.guideAsk'),
  };
}

export function stopConfirmation(model) {
  const paths = model.worktree.paths.length ? model.worktree.paths.join(', ') : t('intervene.noPaths');
  return {
    title: t('intervene.stopTitle'),
    target: { session: model.session, instance: model.instance, bead: model.bead, task: model.task,
      worktree: { state: model.worktree.state, paths: [...model.worktree.paths], fingerprint: model.worktree.fingerprint } },
    lines: [
      t('answer.confirmWorker', { session: model.session, instance: model.instance }),
      t('answer.confirmTask', { task: model.task, bead: model.bead }),
      t('intervene.worktreeLine', { state: model.worktree.state, paths }),
      t('intervene.stopNote'),
    ],
    ask: t('intervene.stopAsk'),
  };
}

/** Only the identifiers enter the new private draft; no worker text is accepted here. */
export function scopeHandoff(model) {
  if (!model.active || !BEAD.test(model.bead ?? '') || !TASK.test(model.task ?? '')) {
    return { ok: false, problem: model.reason ?? t('intervene.noIdentity') };
  }
  const title = `${model.bead} ${model.task}`;
  if ([...title].length > 120) return { ok: false, problem: t('intervene.titleLimit') };
  return { ok: true, bead: model.bead, task: model.task, title };
}

export function actionFields(model, action, text = '') {
  const fields = { action, session: model.session, instance: model.instance, bead: model.bead,
    task: model.task, confirmed: true };
  return action === 'steer' ? { ...fields, text } : { ...fields, worktree: model.worktree.fingerprint };
}

export function resultText(action) {
  if (action?.state === 'cancelled') return t('intervene.cancelled');
  if (action?.state === 'done') return action.message || t('intervene.done');
  if (action?.code === 'stale' || action?.code === 'stale_worktree') return t('intervene.stale');
  if (action?.code === 'unknown_ownership') return t('intervene.ownership');
  return t('intervene.failed', { reason: action?.message || action?.code || t('answer.noReply') });
}

export function createInterventionPanel({ name, run, randomUUID, reload, createDraft, navigate }) {
  const node = el('section', { class: 'session-intervention', 'aria-labelledby': 'intervention-title' });
  const input = textarea({ rows: 3, maxlength: GUIDANCE_BYTES, 'aria-label': t('intervene.inputLabel') });
  const inputField = field({ id: 'intervention-guidance', label: t('intervene.fieldLabel'), control: input,
    live: true, counter: t('answer.counter', { bytes: 0, max: GUIDANCE_BYTES }) });
  const guide = button({ label: t('intervene.guide'), variant: 'primary' });
  const stop = button({ label: t('intervene.stop'), variant: 'danger' });
  const handoff = button({ label: t('intervene.handoff'), variant: 'quiet' });
  const status = el('p', { class: 'session-intervention-status', role: 'status' });
  const controls = el('div', { class: 'session-intervention-controls' });
  let model = interventionModel(null);
  const keys = new Map();
  let handoffTarget = null;
  let handoffRequest = null;
  const sync = () => {
    const value = typeof input.value === 'string' ? input.value : '';
    const checked = checkGuidance(model, value);
    setField(inputField, { counter: t('answer.counter', { bytes: bytes(value), max: GUIDANCE_BYTES }),
      problem: value && !checked.ok ? checked.problem : '' });
  };
  input.addEventListener('input', sync);

  async function submit(action, text = '') {
    const checked = action === 'steer' ? checkGuidance(model, text) : { ok: model.active && Boolean(model.worktree.fingerprint) };
    if (!checked.ok) {
      status.textContent = action === 'steer' ? checked.problem : (model.reason ?? t('intervene.noPreview'));
      return;
    }
    const fields = actionFields(model, action, text);
    const keyOf = JSON.stringify(fields);
    if (!keys.has(keyOf)) keys.set(keyOf, randomUUID().toLowerCase());
    setBusy(action === 'steer' ? guide : stop, true, action === 'steer' ? t('answer.sending') : t('intervene.stopping'));
    try {
      const ended = await run({ name: ACTION, fields, key: keys.get(keyOf),
        ...(action === 'steer' ? guidanceConfirmation(model, text) : stopConfirmation(model)) });
      status.textContent = resultText(ended);
      if (ended?.state !== 'failed') keys.delete(keyOf);
      if (ended?.state === 'done') reload();
    } finally {
      setBusy(action === 'steer' ? guide : stop, false);
    }
  }
  guide.addEventListener('click', () => {
    sync();
    const checked = checkGuidance(model, input.value);
    if (checked.ok) return submit('steer', checked.text);
    status.textContent = checked.problem;
    return undefined;
  });
  stop.addEventListener('click', () => submit('stop'));
  handoff.addEventListener('click', async () => {
    const decision = scopeHandoff(model);
    if (!decision.ok || typeof createDraft !== 'function') {
      status.textContent = decision.problem ?? t('intervene.draftUnavailable');
      return;
    }
    if (!handoffRequest || handoffTarget !== `${decision.bead}\0${decision.task}`) {
      handoffTarget = `${decision.bead}\0${decision.task}`;
      handoffRequest = randomUUID().toLowerCase();
    }
    setBusy(handoff, true, t('intervene.creating'));
    try {
      const made = await createDraft(decision.title, handoffRequest);
      const id = made?.body?.draft?.id;
      if (!made?.ok || typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) {
        status.textContent = made?.text || t('intervene.draftFailed');
        return;
      }
      handoffRequest = null;
      status.textContent = t('intervene.draftMade');
      navigate?.(id);
    } finally {
      setBusy(handoff, false);
    }
  });

  // `options.chat` is the chat link of a session that has a conversation: the reply goes there,
  // so the panel drops its own steer field and keeps only Stop and the Planner draft.
  function update(data, options = {}) {
    const chat = typeof options.chat === 'string' && options.chat ? options.chat : null;
    model = interventionModel(data);
    node.hidden = !model.active;
    clear(node);
    node.append(el('h2', { id: 'intervention-title' }, t('intervene.heading')));
    if (model.active) {
      const explanation = el('details', { class: 'session-intervention-explanation' },
        el('summary', null, t('intervene.about')),
        el('p', { class: 'ds-hint' }, t('intervene.aboutLead', { session: model.session, task: model.task, bead: model.bead })),
        el('p', { class: 'ds-hint' }, t('intervene.aboutScope'),
          el('a', { href: '#/planner' }, t('intervene.openPlanner'))));
      node.append(explanation);
      if (chat) {
        node.append(el('p', { class: 'session-intervention-chat' }, el('a', { href: chat, class: 'ds-btn ds-btn-primary' }, t('intervene.replyInChat'))), controls);
        controls.append(stop);
      } else {
        node.append(inputField, controls);
        controls.append(guide, stop);
      }
      node.append(handoff);
      if (model.worktree.state === 'dirty') {
        node.append(notice({ kind: 'warning', title: t('intervene.dirty') }, model.worktree.paths.join(', ') || t('intervene.changedFiles')));
      } else if (model.worktree.state === 'clean') {
        node.append(el('p', { class: 'ds-hint' }, t('intervene.clean')));
      }
      node.append(status);
      if (!chat) sync();
    }
  }

  update(null);
  return { node, update, model: () => model };
}
