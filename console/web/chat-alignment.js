// TASK-CWA-003: how the chat panel aligns at the newest message after layout. The panel decides
// when to align and when to cancel; this module keeps the two-frame wait, the font-load wait, the
// generation token that cancels a stale alignment and the reader's scroll intent off the end.

const browserFrames = {
  request: (callback) => globalThis.requestAnimationFrame(callback),
  cancel: (frame) => globalThis.cancelAnimationFrame?.(frame),
  supported: () => typeof globalThis.requestAnimationFrame === 'function',
};
const browserFonts = () => globalThis.document?.fonts?.ready;

/**
 * @param {{ align: () => void, disposed?: () => boolean,
 *   frames?: { request: (cb: () => void) => unknown, cancel: (frame: unknown) => void, supported?: () => boolean },
 *   fonts?: () => unknown }} options
 */
export function createChatAlignment({ align, disposed = () => false, frames = browserFrames, fonts = browserFonts } = {}) {
  let pending = false;
  let intent = false;
  let generation = 0;
  const scheduled = new Set();
  let fontWait = null;

  function cancel() {
    generation += 1;
    pending = false;
    intent = false;
    for (const frame of scheduled) frames.cancel(frame);
    scheduled.clear();
    if (fontWait) fontWait.cancelled = true;
    fontWait = null;
  }

  function scheduleFrame(token, callback) {
    const frame = frames.request(() => {
      scheduled.delete(frame);
      if (!disposed() && pending && token === generation) callback();
    });
    scheduled.add(frame);
  }

  function schedulePair(token, done) {
    scheduleFrame(token, () => scheduleFrame(token, () => {
      if (disposed() || token !== generation || !pending) return;
      align();
      done();
    }));
  }

  function start() {
    if ((frames.supported ? !frames.supported() : false) || disposed()) return;
    const token = ++generation;
    pending = true;
    // The pane can acquire its final scroll height when the web font finishes loading, after the
    // first pair of frames. A generation token cancels its effect on teardown or reader movement.
    const ready = fonts();
    const waitsForFonts = Boolean(ready && typeof ready.then === 'function');
    let firstPairDone = false;
    let fontsSettled = !waitsForFonts;
    const validWait = (wait) => !disposed() && !wait.cancelled && fontWait === wait && token === generation;
    if (waitsForFonts) {
      const wait = { cancelled: false };
      fontWait = wait;
      Promise.resolve(ready).then(() => {
        if (!validWait(wait)) return;
        fontWait = null;
        fontsSettled = true;
        if (firstPairDone) schedulePair(token, () => { pending = false; });
      }, () => {
        if (!validWait(wait)) return;
        fontWait = null;
        fontsSettled = true;
        if (firstPairDone) pending = false;
      });
    }
    schedulePair(token, () => {
      firstPairDone = true;
      if (fontsSettled) pending = false;
    });
  }

  /** The reader's own scroll gesture; it matters only while an alignment is pending. */
  function markIntent() { if (pending) intent = true; }

  /** A scroll event: the reader's intent cancels the alignment only when the pane is off the end. */
  function scrolled(atEnd) {
    if (pending && intent && !atEnd) cancel();
    intent = false;
  }

  return { start, cancel, markIntent, scrolled, get pending() { return pending; } };
}
