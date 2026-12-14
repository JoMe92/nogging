// Bounded owner controls on one live Lead (console-product-workspace TASK-NCW-025).
// Text always goes through the named, confirmed action; this view has no terminal or key-input path.
import { el, clear } from './dom.js';
import { button, field, notice, setBusy, setField, textarea } from './components.js';

export const GUIDANCE_BYTES = 2048;
export const ACTION = 'session.intervene';
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/u;
const bytes = (text) => new TextEncoder().encode(text).length;

export const REASONS = Object.freeze({
  unknown_session: 'This session is not known here, so no action is available.',
  ended: 'This Lead has ended. Nothing is sent and it will not be restarted here.',
  not_lead: 'Only a Lead with one known task can be guided or stopped here.',
  unknown_task: 'The Bead or its planned task is unknown. Nothing can be sent safely.',
  unknown_ownership: 'Ownership could not be verified. Nothing can be sent or stopped.',
  unsupported_transport: 'This Lead has no verified delivery path for guidance.',
  worktree_unknown: 'The worktree state could not be read, so stop is unavailable.',
});
const BEAD = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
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
  if (!text.trim()) return { ok: false, problem: 'Write guidance for the current task.' };
  if (bytes(text) > GUIDANCE_BYTES) return { ok: false, problem: `Guidance is limited to ${GUIDANCE_BYTES} bytes.` };
  if (HIDDEN.test(text)) return { ok: false, problem: 'Guidance cannot contain control or invisible characters.' };
  return { ok: true, text: text.trim() };
}

export function guidanceConfirmation(model, text) {
  return {
    title: 'Guide this Lead on its current task',
    target: { session: model.session, instance: model.instance, bead: model.bead, task: model.task, text },
    lines: [
      `Worker: ${model.session} (launch ${model.instance})`,
      `Task: ${model.task} on ${model.bead}`,
      `Guidance: “${text}”`,
      'This goes to this launch only. If the agreed scope changes, take that decision to a new private Planner draft.',
    ],
    ask: 'Send this guidance now?',
  };
}

export function stopConfirmation(model) {
  const paths = model.worktree.paths.length ? model.worktree.paths.join(', ') : 'No uncommitted paths';
  return {
    title: 'Stop this Lead and preserve its work',
    target: { session: model.session, instance: model.instance, bead: model.bead, task: model.task,
      worktree: { state: model.worktree.state, paths: [...model.worktree.paths], fingerprint: model.worktree.fingerprint } },
    lines: [
      `Worker: ${model.session} (launch ${model.instance})`,
      `Task: ${model.task} on ${model.bead}`,
      `Worktree: ${model.worktree.state}; ${paths}`,
      'The session will stop after its normal grace period. No cleanup or automatic restart occurs. A later start uses ordinary release and eligibility checks.',
    ],
    ask: 'Stop this Lead now?',
  };
}

/** Only the identifiers enter the new private draft; no worker text is accepted here. */
export function scopeHandoff(model) {
  if (!model.active || !BEAD.test(model.bead ?? '') || !TASK.test(model.task ?? '')) {
    return { ok: false, problem: model.reason ?? 'The Bead or task identity is unavailable.' };
  }
  const title = `${model.bead} ${model.task}`;
  if ([...title].length > 120) return { ok: false, problem: 'The Bead and task identifiers exceed the Planner title limit.' };
  return { ok: true, bead: model.bead, task: model.task, title };
}

export function actionFields(model, action, text = '') {
  const fields = { action, session: model.session, instance: model.instance, bead: model.bead,
    task: model.task, confirmed: true };
  return action === 'steer' ? { ...fields, text } : { ...fields, worktree: model.worktree.fingerprint };
}

export function resultText(action) {
  if (action?.state === 'cancelled') return 'Nothing was sent or stopped.';
  if (action?.state === 'done') return action.message || 'The action is complete.';
  if (action?.code === 'stale' || action?.code === 'stale_worktree') return 'Nothing changed. The worker or worktree changed after preview; refresh and review it again.';
  if (action?.code === 'unknown_ownership') return 'Nothing changed. Ownership could not be verified.';
  return `Nothing was confirmed: ${action?.message || action?.code || 'the Console did not answer'}.`;
}

export function createInterventionPanel({ name, run, randomUUID, reload, createDraft, confirmScope, navigate }) {
  const node = el('section', { class: 'session-intervention', 'aria-labelledby': 'intervention-title' });
  const input = textarea({ rows: 3, maxlength: GUIDANCE_BYTES, 'aria-label': 'Guidance for the current task' });
  const inputField = field({ id: 'intervention-guidance', label: 'Bounded guidance for the current task', control: input,
    live: true, counter: `0 / ${GUIDANCE_BYTES} bytes` });
  const guide = button({ label: 'Review and send guidance', variant: 'primary' });
  const stop = button({ label: 'Review and stop Lead', variant: 'danger' });
  const handoff = button({ label: 'Create Planner draft for scope decision', variant: 'quiet' });
  const status = el('p', { class: 'session-intervention-status', role: 'status' });
  const controls = el('div', { class: 'session-intervention-controls' });
  let model = interventionModel(null);
  const keys = new Map();
  let handoffTarget = null;
  let handoffRequest = null;
  const sync = () => {
    const value = typeof input.value === 'string' ? input.value : '';
    const checked = checkGuidance(model, value);
    setField(inputField, { counter: `${bytes(value)} / ${GUIDANCE_BYTES} bytes`,
      problem: value && !checked.ok ? checked.problem : '' });
  };
  input.addEventListener('input', sync);

  async function submit(action, text = '') {
    const checked = action === 'steer' ? checkGuidance(model, text) : { ok: model.active && Boolean(model.worktree.fingerprint) };
    if (!checked.ok) {
      status.textContent = action === 'steer' ? checked.problem : (model.reason ?? 'The worktree preview is unavailable.');
      return;
    }
    const fields = actionFields(model, action, text);
    const keyOf = JSON.stringify(fields);
    if (!keys.has(keyOf)) keys.set(keyOf, randomUUID().toLowerCase());
    setBusy(action === 'steer' ? guide : stop, true, action === 'steer' ? 'Sending…' : 'Stopping…');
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
      status.textContent = decision.problem ?? 'Planner draft creation is unavailable.';
      return;
    }
    if (!handoffRequest || handoffTarget !== `${decision.bead}\0${decision.task}`) {
      handoffTarget = `${decision.bead}\0${decision.task}`;
      handoffRequest = randomUUID().toLowerCase();
    }
    if (typeof confirmScope !== 'function' || !confirmScope(decision)) {
      status.textContent = 'No Planner draft was created.';
      return;
    }
    setBusy(handoff, true, 'Creating draft…');
    try {
      const made = await createDraft(decision.title, handoffRequest);
      const id = made?.body?.draft?.id;
      if (!made?.ok || typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) {
        status.textContent = made?.text || 'The Planner draft was not created.';
        return;
      }
      handoffRequest = null;
      status.textContent = 'A private Planner draft was created with the Bead and task IDs.';
      navigate?.(id);
    } finally {
      setBusy(handoff, false);
    }
  });

  function update(data) {
    model = interventionModel(data);
    node.hidden = !model.active;
    clear(node);
    node.append(el('h2', { id: 'intervention-title' }, 'Intervene in this task'));
    if (model.active) {
      const explanation = el('details', { class: 'session-intervention-explanation' },
        el('summary', null, 'About these actions'),
        el('p', { class: 'ds-hint' }, `Lead ${model.session}, task ${model.task} on ${model.bead}. Guidance is limited to this task.`),
        el('p', { class: 'ds-hint' }, 'A scope decision opens a new private draft using only these IDs. ',
          el('a', { href: '#/planner' }, 'Open Planner')));
      node.append(explanation);
      node.append(inputField, controls);
      controls.append(guide, stop);
      node.append(handoff);
      if (model.worktree.state === 'dirty') {
        node.append(notice({ kind: 'warning', title: 'Uncommitted work will be preserved' }, model.worktree.paths.join(', ') || 'Changed files are present.'));
      } else if (model.worktree.state === 'clean') {
        node.append(el('p', { class: 'ds-hint' }, 'The worktree is clean. Stop still preserves the worktree and does not restart the Lead.'));
      }
      node.append(status);
      sync();
    }
  }

  update(null);
  return { node, update, model: () => model };
}
