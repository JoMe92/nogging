import { createSecretSource } from './secret.js';
import { OPAQUE_ID } from './planner/store.js';

const OWNER_COOKIE = /^nogg-owner-([0-9]{1,5})$/;
const secretSources = new WeakMap();

/** The secret source of a Console's state directory, made once per server. */
export function secretsFor(deps) {
  if (deps.secrets) return deps.secrets;
  if (typeof deps.stateDir !== 'string' || !deps.stateDir) return null;
  if (!secretSources.has(deps)) secretSources.set(deps, createSecretSource(deps.stateDir));
  return secretSources.get(deps);
}

/** Every owner cookie of a request, whatever port it was named for: `[name, value]` pairs, at most 8. */
export function ownerCookies(header) {
  if (typeof header !== 'string') return [];
  const found = [];
  for (const pair of header.split(';')) {
    const at = pair.indexOf('=');
    const name = at > 0 ? pair.slice(0, at).trim() : '';
    if (OWNER_COOKIE.test(name)) found.push([name, pair.slice(at + 1).trim()]);
  }
  return found.slice(0, 8);
}

/**
 * The identity the request's owner cookies stand for. Keys of the same owner (one device's cookie
 * under an old and a new port name) are one identity; keys of two owners are ambiguous, never a
 * choice, so a cookie planted by another page on the same host cannot switch the owner silently.
 */
export function identityOf(owners, header) {
  let chosen = null;
  for (const [name, value] of ownerCookies(header)) {
    const identity = owners.identify(value);
    if (!identity || !OPAQUE_ID.test(identity.owner)) continue;
    if (chosen && chosen.identity.owner !== identity.owner) return { ambiguous: true, identity: null };
    if (!chosen) chosen = { identity, name, key: value };
  }
  return chosen ?? { identity: null };
}
