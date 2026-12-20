// The PO's own sent images, shown again (console-chat-images-for-agents Decision 2, TASK-CAI-002).
//
// An owner bubble renders each image line as a "Bild angehängt" chip carrying the image id
// (`data-image-id`, from the file name; the path is never shown). On an enrolled device this view
// reads each id once through `GET /api/v1/planner/chat-images/<id>` with this session's CSRF token,
// turns the answer into a `blob:` object URL (the Console policy allows `img-src blob:`) and shows a
// thumbnail at most 160 px wide in place of the chip's text. Tapping it shows the image at the pane's
// width; tapping again closes it. Any refusal keeps the chip, without a notice. At most four reads run
// at once; every object URL is revoked when the conversation closes. A device that is not enrolled
// makes no read at all.
import { el } from './dom.js';

export const IMAGE_READS_AT_ONCE = 4;
const ID = /^[0-9a-f]{32}$/;
export const imageReadPath = (id) => `/api/v1/planner/chat-images/${id}`;

/** Every chip under `root` that names an image id and was not handled yet. */
function chipsUnder(root) {
  const found = [];
  const visit = (node) => {
    if (!node || node.tag === '#text') return;
    const id = node.getAttribute?.('data-image-id');
    if (id && ID.test(id) && !node.getAttribute('data-image-state')) found.push(node);
    for (const child of Array.from(node.children ?? [])) visit(child);
  };
  visit(root);
  return found;
}

/**
 * @param {{fetch: Function, enrolled: () => Promise<boolean>, createObjectURL: (blob: Blob) => string,
 *   revokeObjectURL: (url: string) => void, limit?: number}} deps
 */
export function createChatImageView({ fetch, enrolled, createObjectURL, revokeObjectURL, limit = IMAGE_READS_AT_ONCE }) {
  let closed = false;
  let allowed = null;
  let token = null;
  let running = 0;
  const queue = [];
  /** id -> Promise of an object URL or null; each id is read once. */
  const reads = new Map();
  const urls = new Set();

  const csrf = async () => {
    token ??= fetch('/api/v1/csrf', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (answer) => (answer.status === 200 ? (await answer.json())?.token : null))
      .catch(() => null);
    const got = await token;
    if (typeof got !== 'string') { token = null; return null; }
    return got;
  };

  const pump = () => {
    while (!closed && running < limit && queue.length) {
      const job = queue.shift();
      running += 1;
      job.run().finally(() => { running -= 1; pump(); });
    }
  };
  /** Runs `work` when one of the `limit` slots is free. */
  const slot = (work) => new Promise((resolve) => { queue.push({ resolve, run: () => work().then(resolve, () => resolve(null)) }); pump(); });

  const readImage = (id) => {
    if (!reads.has(id)) {
      reads.set(id, slot(async () => {
        if (closed) return null;
        const get = async () => {
          const csrfToken = await csrf();
          if (!csrfToken || closed) return null;
          return fetch(imageReadPath(id), { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Nogg-Csrf': csrfToken } });
        };
        let answer = await get();
        // A token that changed since it was fetched: fetch a fresh one and try once more.
        if (answer?.status === 403) { token = null; answer = await get(); }
        if (!answer) return null;
        const type = answer.headers?.get?.('content-type') ?? '';
        if (answer.status !== 200 || !/^image\/(jpeg|png)$/.test(type)) return null;
        const blob = await answer.blob();
        if (closed) return null;
        const url = createObjectURL(blob);
        urls.add(url);
        return url;
      }));
    }
    return reads.get(id);
  };

  const showThumb = (chip, url) => {
    const image = el('img', { class: 'chat-image-thumb', src: url, alt: '' });
    const button = el('button', { class: 'chat-image-open', type: 'button', 'aria-expanded': 'false', 'aria-label': chip.textContent,
      on: { click: () => {
        const open = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(open));
        image.className = open ? 'chat-image-thumb chat-image-full' : 'chat-image-thumb';
      } } }, image);
    chip.textContent = '';
    chip.appendChild(button);
    chip.setAttribute('data-image-state', 'shown');
  };

  return {
    /** Replaces each new chip under `root` with its thumbnail when the read succeeds; a refusal keeps the chip. */
    async scan(root) {
      if (closed) return;
      const chips = chipsUnder(root);
      if (!chips.length) return;
      for (const chip of chips) chip.setAttribute('data-image-state', 'pending');
      if (allowed === null) allowed = Promise.resolve().then(enrolled).then((yes) => yes === true, () => false);
      if (!(await allowed)) { for (const chip of chips) chip.setAttribute('data-image-state', 'kept'); return; }
      await Promise.all(chips.map(async (chip) => {
        const url = await readImage(chip.getAttribute('data-image-id'));
        if (closed) return;
        if (url) showThumb(chip, url); else chip.setAttribute('data-image-state', 'kept');
      }));
    },
    /** The conversation closed: no more reads, every object URL revoked. */
    dispose() {
      closed = true;
      for (const job of queue.splice(0)) job.resolve(null);
      for (const url of urls) revokeObjectURL(url);
      urls.clear();
    },
  };
}
