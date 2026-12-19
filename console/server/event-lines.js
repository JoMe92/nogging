/**
 * Incremental newline-delimited JSON for the Console's event streams (`nogg api watch`, `nogg
 * planner turn`). The caller owns the process, its errors and its lifecycle; this module only
 * splits already-decoded UTF-8 text into lines and hands each parsed record on.
 *
 * Semantics kept from the two loops it replaces: a chunk may end mid-line; blank lines are
 * skipped; lines are delivered in order; a line that is not JSON, or that `accept` refuses,
 * stops the reader at once; `deliver` returning true stops the reader; and the byte limit is
 * checked only against the unfinished rest after every complete line of a chunk was handled.
 *
 * @param {object} options
 * @param {number} options.maxLineBytes the most bytes an unfinished line may hold
 * @param {() => boolean} options.stopped true once the consumer ended; later text is ignored
 * @param {(event: any) => boolean} options.accept validate one record; false means the caller failed the stream
 * @param {(event: any) => boolean} options.deliver hand one record on; true means stop reading
 * @param {() => void} options.badJson a complete line was not JSON
 * @param {() => void} options.tooLong the unfinished line passed `maxLineBytes`
 * @returns {{push: (text: string) => void, clear: () => void}}
 */
export function createEventLines({ maxLineBytes, stopped, accept, deliver, badJson, tooLong }) {
  let buffered = '';
  function push(text) {
    if (stopped()) return;
    buffered += text;
    let newline;
    while ((newline = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
      if (line.trim() === '') continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        badJson();
        return;
      }
      if (!accept(event)) return;
      if (deliver(event)) return;
    }
    if (Buffer.byteLength(buffered) > maxLineBytes) tooLong();
  }
  return { push, clear() { buffered = ''; } };
}
