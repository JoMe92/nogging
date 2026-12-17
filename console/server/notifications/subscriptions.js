// One push subscription per enrolled device, in the owner's private planner state:
// `planner/owners/<owner>/push/<device>.json` holds the endpoint, the kind the owner chose
// ("needs_you": "Braucht dich" only, or "all": also "Info"), whether it also chose the
// Orchestrator's new replies (`replies`, console-chat-ux-3 Decision 5, off unless true) and when it was made. Nothing else of
// the browser's subscription is kept: an empty push needs no payload keys. A subscription is
// removed on opt-out and when its device is revoked (planner/owner.js), and a device that is no
// longer active in its owner's record is never listed, so a revoked device is never notified.
import { OPAQUE_ID, namesIn, readDoc, removeDoc, writeDoc } from '../planner/store.js';
import { allowedEndpoint } from './push.js';

export const KINDS = Object.freeze(['needs_you', 'all']);

/** A refused subscription request; the message never echoes the endpoint. */
export class SubscriptionRefused extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The path of one device's subscription. */
export const subscriptionPath = (state, owner, device) => state.path('owners', owner, 'push', `${device}.json`);

/** @param {ReturnType<typeof import('../planner/store.js').openPlannerState>} state */
export function createSubscriptions(state, { now = Date.now } = {}) {
  const read = (owner, device) => {
    if (!OPAQUE_ID.test(owner) || !OPAQUE_ID.test(device)) return null;
    let doc = null;
    try {
      doc = readDoc(subscriptionPath(state, owner, device));
    } catch {
      return null;
    }
    const endpoint = allowedEndpoint(doc?.endpoint);
    return endpoint && KINDS.includes(doc.kind) ? { owner, device, endpoint, kind: doc.kind, replies: doc.replies === true } : null;
  };
  const activeDevices = (owner) => {
    let record = null;
    try {
      record = readDoc(state.path('owners', owner, 'owner.json'));
    } catch {
      return new Set();
    }
    return new Set((Array.isArray(record?.devices) ? record.devices : []).filter((d) => d && !d.revoked_at).map((d) => d.id));
  };
  return {
    get: (identity) => read(identity.owner, identity.device),
    /** Store this device's subscription; an endpoint off the allow-list is refused. */
    put(identity, { endpoint, kind, replies = false } = {}) {
      const allowed = allowedEndpoint(endpoint);
      if (!allowed) {
        throw new SubscriptionRefused(400, 'endpoint_refused', 'only an https endpoint of a known browser push service is accepted');
      }
      if (!KINDS.includes(kind)) throw new SubscriptionRefused(400, 'bad_request', `kind is one of ${KINDS.join(', ')}`);
      if (typeof replies !== 'boolean') throw new SubscriptionRefused(400, 'bad_request', 'replies is true or false');
      state.ensure('owners', identity.owner, 'push');
      writeDoc(subscriptionPath(state, identity.owner, identity.device), { endpoint: allowed, kind, replies, at: new Date(now()).toISOString() });
      return { owner: identity.owner, device: identity.device, endpoint: allowed, kind, replies };
    },
    remove: (identity) => removeDoc(subscriptionPath(state, identity.owner, identity.device)),
    /** Every subscription of an active device. */
    all() {
      const found = [];
      for (const owner of namesIn(state.path('owners'))) {
        if (!OPAQUE_ID.test(owner)) continue;
        let names = [];
        try {
          names = namesIn(state.path('owners', owner, 'push'));
        } catch {
          continue;
        }
        if (names.length === 0) continue;
        const active = activeDevices(owner);
        for (const name of names) {
          const device = name.replace(/\.json$/, '');
          const sub = name.endsWith('.json') && active.has(device) ? read(owner, device) : null;
          if (sub) found.push(sub);
        }
      }
      return found;
    },
  };
}
