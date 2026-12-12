/**
 * Nogging web-fetch: a bounded `web_fetch` tool for trusted Pi sessions
 * (pi-harness-parity Decision 9).
 *
 * The launcher exports the session's authority (Decision 2). The tool exists
 * only when that authority is `trusted`, the session is not read-only and its
 * role is not `loop`; anything else, a missing value included, registers
 * nothing, matching Claude's restricted `WebFetch` deny.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Env = Record<string, string | undefined>;

/** Whether this session may have the web tool at all. Fails closed. */
export function webFetchAllowed(env: Env): boolean {
  if (env.NOGG_SESSION_AUTHORITY !== "trusted") return false;
  const readOnly = env.NOGG_SESSION_READ_ONLY;
  if (readOnly !== undefined && readOnly !== "" && readOnly !== "0") return false;
  if (env.NOGG_SESSION_ROLE === "loop") return false;
  return true;
}

export type Deps = { env?: Env };

export function create(deps: Deps = {}) {
  return function factory(_pi: ExtensionAPI): void {
    if (!webFetchAllowed(deps.env ?? process.env)) return;
  };
}

export default function (pi: ExtensionAPI): void {
  create()(pi);
}
