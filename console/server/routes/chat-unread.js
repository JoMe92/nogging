import { chatReads, sendReadError } from './chat.js';
// TASK-CX3-004: where each Orchestrator, Planning and Lead conversation's newest agent message is, for
// the unread marks. Identity and a cursor only, never text; a bounded backward read per conversation,
// a bound on the number of conversations, and the same in-flight bound as the transcript reads.
let unreadRead = null;
export default {
  name: 'chat-unread',
  auth: true,
  methods: ['GET'],
  match(pathname) {
    return pathname === '/api/v1/chat-unread' ? {} : null;
  },
  handle(ctx) {
    if (!ctx.deps.nogg) {
      ctx.sendJson(503, { error: { code: 'unavailable', message: 'the conversations are not available' } });
      return;
    }
    if (!unreadRead) {
      if (!chatReads.take()) {
        ctx.sendJson(429, { error: { code: 'busy', message: 'too many conversation reads at once; try again' } }, { 'Retry-After': '1' });
        return;
      }
      try {
        unreadRead = Promise.resolve(ctx.deps.nogg.call('chat-unread', []));
      } catch (error) {
        unreadRead = Promise.reject(error);
      }
      unreadRead.then(() => {}, () => {}).finally(() => { chatReads.release(); unreadRead = null; });
    }
    return unreadRead.then((data) => {
      ctx.sendJson(200, { data }, { 'Cache-Control': 'no-store' });
    }, (error) => sendReadError(ctx, error));
  },
};
