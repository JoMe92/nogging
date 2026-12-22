import { CSRF_HEADER, csrfMatches } from './csrf.js';
import { createOwners } from './planner/owner.js';
import { PlannerUnavailable, openPlannerState } from './planner/store.js';
import { secretsFor } from './routes/actions.js';
import { identityOf } from './routes/planner.js';

/** Return the enrolled identity or answer once and return null. Check the request before opening state. */
export function ownerOf(ctx, refuse, { need, only, unavailable }) {
  const { deps, req, session, secureCookie } = ctx;
  if (!csrfMatches(secretsFor(deps)?.current() ?? null, session?.id, req.headers[CSRF_HEADER])) {
    refuse(403, 'csrf_required', `${need} needs this session's X-Nogg-Csrf token`);
    return null;
  }
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || origin !== `${secureCookie ? 'https:' : 'http:'}//${req.headers.host}`) {
    refuse(403, 'wrong_origin', `${need} needs a request from this Console's own origin`);
    return null;
  }
  let found;
  try {
    const state = openPlannerState({ stateDir: deps.stateDir, root: deps.root });
    const owners = createOwners(state, { now: deps.now ?? Date.now });
    found = identityOf(owners, req.headers.cookie);
  } catch (error) {
    if (error instanceof PlannerUnavailable) refuse(503, error.code, error.message);
    else refuse(503, unavailable, 'the enrolled devices cannot be read');
    return null;
  }
  if (found.ambiguous || !found.identity) {
    refuse(403, 'owner_required', only);
    return null;
  }
  return found.identity;
}
