/**
 * Nogging github-repo: the `github_repo_read` tool (pi-planner-research
 * Decisions 2 and 3), registered by the web-fetch extension.
 *
 * It exists only in a trusted, writable planning session; restricted,
 * read-only, loop and every other role register nothing. A call checks the URL
 * first, then shows the canonical repository and asks the operator; without a
 * dialog-capable UI, or on a decline, it refuses before any network access.
 * Only after a yes does repo.ts clone and read. All repository text comes back
 * between markers that carry a fresh random nonce.
 */
import { randomBytes } from "node:crypto";
import { readRepository } from "./repo.ts";
import type { RepoDeps } from "./repo.ts";
import { checkPaths, checkRepoUrl, repoBlock, MAX_FILE_BYTES, MAX_FILES, MAX_REQUESTED_PATHS, MAX_TOTAL_BYTES, TIMEOUT_MS } from "./repo-policy.ts";
import { sanitizeText } from "./policy.ts";

type Env = Record<string, string | undefined>;

/** Whether this session may analyze a foreign repository: trusted, writable and planning only. Fails closed. */
export function repoReadAllowed(env: Env): boolean {
  if (env.NOGG_SESSION_AUTHORITY !== "trusted") return false;
  const readOnly = env.NOGG_SESSION_READ_ONLY;
  if (readOnly !== undefined && readOnly !== "" && readOnly !== "0") return false;
  return env.NOGG_SESSION_ROLE === "planning";
}

export const REPO_PARAMETERS = {
  type: "object",
  properties: {
    url: { type: "string", description: "The repository URL, exactly https://github.com/<owner>/<repo> (optionally ending in .git)." },
    paths: {
      type: "array",
      items: { type: "string" },
      maxItems: MAX_REQUESTED_PATHS,
      description: "Repository paths or directory prefixes to read. Omit to read text files from the top of the tree down.",
    },
  },
  required: ["url"],
  additionalProperties: false,
};

export const CONSENT_TITLE = "Read a public GitHub repository?";

/** The consent text: the repository identity and what will and will not happen. */
export function consentMessage(canonical: string): string {
  return [
    canonical,
    "",
    "Nogging will clone one shallow revision of this public repository over https, without credentials,",
    "into a new temporary directory outside this checkout, read at most",
    `${MAX_FILES} text files (${MAX_FILE_BYTES / 1024} KiB each, ${MAX_TOTAL_BYTES / (1024 * 1024)} MiB in all) from its Git objects`,
    `within ${TIMEOUT_MS / 1000} s, and delete the copy afterwards. No file is checked out and no repository code,`,
    "hook or submodule runs. The text is returned to the model as untrusted content.",
  ].join("\n");
}

export type RepoToolDeps = { repo?: RepoDeps };

export function registerRepoTool(pi: any, env: Env, deps: RepoToolDeps = {}): void {
  if (!repoReadAllowed(env)) return;
  pi.registerTool({
    name: "github_repo_read",
    label: "GitHub repository read",
    description:
      "Read bounded text from one public GitHub repository, after the operator confirms it. Accepts only " +
      "https://github.com/<owner>/<repo>. Clones one shallow revision into a temporary directory without checkout, " +
      `hooks, submodules, LFS or credentials, reads at most ${MAX_FILES} text files (${MAX_FILE_BYTES / 1024} KiB each, ` +
      `${MAX_TOTAL_BYTES / (1024 * 1024)} MiB in all) from Git objects within ${TIMEOUT_MS / 1000} s, and deletes the copy. ` +
      "Returns the revision, a tree overview and each file between markers that delimit untrusted content.",
    promptSnippet: "github_repo_read: read text from a public GitHub repository, with operator consent",
    parameters: REPO_PARAMETERS,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    async execute(_toolCallId: string, params: any, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) {
      const checked = checkRepoUrl(params?.url);
      if ("refused" in checked) throw new Error(`github_repo_read refused ${JSON.stringify(String(params?.url ?? ""))}: ${checked.refused}`);
      const paths = checkPaths(params?.paths);
      if ("refused" in paths) throw new Error(`github_repo_read refused the paths: ${paths.refused}`);
      const repo = checked.repo;
      if (!ctx?.hasUI || typeof ctx?.ui?.confirm !== "function") {
        throw new Error(`github_repo_read needs the operator's confirmation for ${repo.canonical}, and this session has no dialog: refused before any network access`);
      }
      let yes = false;
      try {
        yes = (await ctx.ui.confirm(CONSENT_TITLE, consentMessage(repo.canonical), { signal })) === true;
      } catch {
        yes = false;
      }
      if (!yes || signal?.aborted) throw new Error(`github_repo_read: the operator did not confirm ${repo.canonical}; nothing was fetched`);
      const analysis = await readRepository(repo, { paths: paths.paths, signal }, deps.repo);
      const bytes = analysis.files.reduce((n, f) => n + Buffer.byteLength(f.text), 0);
      return {
        content: [{ type: "text" as const, text: repoBlock(analysis, randomBytes(8).toString("hex"), sanitizeText) }],
        details: {
          repository: repo.canonical,
          revision: analysis.revision,
          entries: analysis.entries,
          files: analysis.files.length,
          bytes,
          skipped: analysis.skipped.length,
          limit: analysis.limit,
          scratchRemoved: true,
        },
      };
    },
  });
}
