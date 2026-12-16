// Dictation in the Reply composer (console-chat-send-and-voice Decisions 3 and 4, TASK-CVS-003).
//
// The control exists only inside the composer, which appears after Reply and a step-up. One
// utterance at a time, each started by the owner's explicit Dictate:
//
//   idle        Dictate (or the reason it is unavailable)
//   recording   the microphone is open: Stop, Cancel
//   recognizing the utterance is with this Console's local recognizer
//   consent     only when the Product Owner enabled a cloud provider and local recognition is
//               unavailable or failed: the provider is named and the owner decides for this one
//               utterance; declining sends no audio
//
// The audio lives only in this page's memory, as one Int16Array, and is zeroed and dropped on
// completion, cancellation and failure. Recognized text is appended to the draft, which the owner
// edits and sends through the ordinary confirmation; dictation never sends. A refusal or failure
// leaves the draft exactly as it was. Every browser facility is passed in.
import { el, clear } from './dom.js';
import { button } from './components.js';
import { message as msg } from './messages.js';

export const SAMPLE_RATE = 16_000;
export const MAX_SECONDS = 30;

/** Base64 of 16-bit little-endian PCM. */
export function pcmBase64(samples) {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(binary);
}

/** The draft after a recognized utterance: appended with one space, never replacing what is there. */
export function mergeDraft(draft, text) {
  const before = String(draft ?? '');
  const added = String(text ?? '').trim();
  if (!added) return before;
  return before && !/\s$/.test(before) ? `${before} ${added}` : before + added;
}

/**
 * The capture state machine, independent of the page.
 * @param {{media: {start: () => Promise<{stop: () => Promise<Int16Array>, cancel: () => void}>},
 *   recognize: (samples: Int16Array) => Promise<{ok: true, text: string} | {ok: false, code: string}>,
 *   onChange?: (state: string, detail?: object) => void}} options
 */
export function createCapture({ media, recognize, onChange = () => {} }) {
  let state = 'idle';
  let recorder = null;
  let run = 0;
  const set = (next, detail) => { state = next; onChange(next, detail); };
  return {
    get state() { return state; },
    async start() {
      if (state !== 'idle') return;
      const mine = ++run;
      set('requesting');
      try {
        const opened = await media.start();
        if (mine !== run) { opened.cancel(); return; }
        recorder = opened;
        set('recording');
      } catch (error) {
        if (mine !== run) return;
        recorder = null;
        set('idle', { failure: error?.name === 'NotAllowedError' || error?.name === 'SecurityError' ? 'denied' : 'unsupported' });
      }
    },
    /** Stop recording and recognize; the result text, or null after a failure or cancel. */
    async stop() {
      if (state !== 'recording' || !recorder) return null;
      const mine = run;
      const open = recorder;
      recorder = null;
      set('recognizing');
      let samples = null;
      try {
        samples = await open.stop();
        if (mine !== run) return null;
        const result = await recognize(samples);
        if (mine !== run) return null;
        if (result.ok) { set('idle', { text: result.text }); return result.text; }
        set('idle', { failure: result.code });
        return null;
      } catch {
        if (mine === run) set('idle', { failure: 'recognition_failed' });
        return null;
      } finally {
        samples?.fill(0);
      }
    },
    cancel() {
      if (state === 'idle') return;
      run += 1;
      const open = recorder;
      recorder = null;
      open?.cancel();
      set('idle', { failure: 'cancelled' });
    },
  };
}

/**
 * The browser's microphone as 16 kHz mono 16-bit PCM, bounded to MAX_SECONDS. Nothing is stored.
 * @param {{mediaDevices?: MediaDevices, AudioContext?: typeof AudioContext}} deps
 */
export function browserMedia({ mediaDevices, AudioContext: Context }) {
  return {
    async start() {
      if (!mediaDevices?.getUserMedia || !Context) throw Object.assign(new Error('unsupported'), { name: 'NotSupportedError' });
      const stream = await mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      const context = new Context({ sampleRate: SAMPLE_RATE });
      const source = context.createMediaStreamSource(stream);
      const node = context.createScriptProcessor(4096, 1, 1);
      const limit = SAMPLE_RATE * MAX_SECONDS;
      let chunks = [];
      let length = 0;
      node.onaudioprocess = (event) => {
        if (length >= limit) return;
        const input = event.inputBuffer.getChannelData(0);
        const take = Math.min(input.length, limit - length);
        const out = new Int16Array(take);
        for (let i = 0; i < take; i += 1) out[i] = Math.max(-32768, Math.min(32767, Math.round(input[i] * 32767)));
        chunks.push(out);
        length += take;
      };
      source.connect(node);
      node.connect(context.destination);
      const close = () => {
        node.onaudioprocess = null;
        try { source.disconnect(); node.disconnect(); } catch { /* already gone */ }
        for (const track of stream.getTracks()) track.stop();
        void context.close().catch(() => {});
      };
      return {
        async stop() {
          close();
          const all = new Int16Array(length);
          let at = 0;
          for (const chunk of chunks) { all.set(chunk, at); at += chunk.length; chunk.fill(0); }
          chunks = [];
          return all;
        },
        cancel() {
          close();
          for (const chunk of chunks) chunk.fill(0);
          chunks = [];
        },
      };
    },
  };
}

/**
 * The Dictate control of one composer.
 * @param {{stepUp: () => string | null, getDraft: () => string, setDraft: (text: string) => void,
 *   post: (path: string, body: object) => Promise<{status: number, body: any}>,
 *   status: {local: {available: boolean, name?: string, reason?: string}, cloud: {available: boolean, provider?: string}},
 *   deps: {media: object, confirm: (text: string) => boolean}, onSpent?: () => void}} options
 * onSpent runs once the server has spent the grant: an utterance recognized, or refused as step_up_required.
 */
export function createDictateControl({ stepUp, getDraft, setDraft, post, status, deps, onSpent = () => {} }) {
  const node = el('div', { class: 'chat-voice' });
  const live = el('p', { class: 'ds-hint chat-voice-status', role: 'status', 'aria-live': 'polite' });
  const local = status?.local?.available === true;
  const cloud = status?.cloud?.available === true ? status.cloud.provider : null;

  async function recognize(samples) {
    const audio = pcmBase64(samples);
    if (local) {
      const answer = await post('/api/v1/planner/chat-voice/dictate', { step_up: stepUp(), audio, via: 'local' });
      if (answer.status === 200 && typeof answer.body.text === 'string') return { ok: true, text: answer.body.text };
      if (!cloud || answer.body?.error?.code === 'step_up_required') return { ok: false, code: answer.body?.error?.code ?? 'recognition_failed' };
    }
    if (!cloud) return { ok: false, code: 'local_unavailable' };
    if (!deps.confirm(msg('voice.consent', { provider: cloud }))) return { ok: false, code: 'consent_declined' };
    const granted = await post('/api/v1/planner/chat-voice/consent', { step_up: stepUp(), provider: cloud });
    if (granted.status !== 200 || typeof granted.body?.consent !== 'string') return { ok: false, code: granted.body?.error?.code ?? 'recognition_failed' };
    const answer = await post('/api/v1/planner/chat-voice/dictate', { step_up: stepUp(), audio, via: 'cloud', consent: granted.body.consent });
    if (answer.status === 200 && typeof answer.body.text === 'string') return { ok: true, text: answer.body.text };
    return { ok: false, code: answer.body?.error?.code ?? 'recognition_failed' };
  }

  const capture = createCapture({ media: deps.media, recognize, onChange: (state, detail) => render(state, detail) });

  function render(state, detail = {}) {
    clear(node);
    if (detail.text) setDraft(mergeDraft(getDraft(), detail.text));
    live.textContent = detail.text ? msg('voice.done') : detail.failure ? failureText(detail.failure) : state === 'idle' ? '' : msg(`voice.${state}`);
    if (state === 'recording') {
      node.append(button({ label: msg('voice.stop'), variant: 'primary', class: 'chat-voice-stop', on: { click: () => capture.stop() } }),
        button({ label: msg('voice.cancel'), variant: 'quiet', class: 'chat-voice-cancel', on: { click: () => capture.cancel() } }));
    } else if (state === 'idle') {
      if (local || cloud) node.append(button({ label: msg('voice.dictate'), class: 'chat-voice-start', on: { click: () => capture.start() } }));
    } else {
      node.append(button({ label: msg('voice.cancel'), variant: 'quiet', class: 'chat-voice-cancel', on: { click: () => capture.cancel() } }));
    }
    if (state === 'idle' && !local && !cloud && !live.textContent) live.textContent = msg('voice.unavailable');
    node.append(live);
    // The server spends the grant on the first recognized utterance; a failed recognition keeps it.
    if (detail.text || detail.failure === 'step_up_required') onSpent();
  }

  render('idle');
  return { node, capture, live };
}

function failureText(code) {
  const known = ['denied', 'unsupported', 'cancelled', 'consent_declined', 'nothing_recognized', 'local_unavailable', 'step_up_required'];
  return msg(`voice.failed.${known.includes(code) ? code : 'other'}`);
}
