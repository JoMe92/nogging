/**
 * Nogging github-repo: one bounded, read-only look at a public GitHub
 * repository (pi-planner-research Decision 2), with the rules of repo-policy.ts.
 *
 * Git clones one shallow revision, bare and blob-filtered, into a new scratch
 * directory outside the checkout: no working tree, no checkout, no hooks, no
 * submodules, no LFS, no system or global configuration, no credential helper,
 * no prompt, no redirect and no transport but https. Reading then goes through
 * Git object commands with every transport disabled, so a missing (filtered)
 * blob is never fetched lazily. Git runs with an empty HOME and a fixed
 * environment, so no personal configuration, .netrc or proxy setting is read.
 * The scratch directory is removed in a `finally`, after every Git process has
 * exited, on success, refusal, timeout, cancellation and failure alike.
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, lstat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  blobDecision, blobText, entryDecision, receivedRefusal, treeRefusal,
  MAX_FILE_BYTES, MAX_LISTED_PATHS, MAX_TOTAL_BYTES, TIMEOUT_MS,
} from "./repo-policy.ts";
import type { Analysis, Budget, Repo, RepoFile } from "./repo-policy.ts";

export type RepoDeps = {
  /** The address Git connects to; tests point it at a local remote. Default: the canonical clone URL. */
  remote?: (repo: Repo) => string;
  /** The one transport Git may use. Default https; tests use file. */
  protocol?: "https" | "file";
  /** The git program. Default `git` on PATH. */
  git?: string;
  /** Where the scratch directory is created. Default the system temporary directory. */
  scratchBase?: string;
  /** Directories the scratch directory must lie outside of. Default the current directory and NOGG_SESSION_ROOT. */
  outside?: string[];
  timeoutMs?: number;
  /** How often the received bytes are measured during the clone. */
  pollMs?: number;
  /** Called with the scratch directory once it exists (tests watch its removal). */
  onScratch?: (dir: string) => void;
};

export type ReadOptions = { paths?: string[]; signal?: AbortSignal };

class Limit extends Error {}

const SKIP_LISTED = 200;

/** The fixed environment every Git process gets: nothing from the session leaks in. */
export function gitEnv(home: string, ceiling: string, path = process.env.PATH ?? "/usr/bin:/bin"): Record<string, string> {
  return {
    PATH: path,
    HOME: home,
    // Git never searches above the temporary directory for a repository.
    GIT_CEILING_DIRECTORIES: ceiling,
    XDG_CONFIG_HOME: join(home, ".config"),
    LANG: "C",
    LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_NO_LAZY_FETCH: "1",
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_PROTOCOL_FROM_USER: "0",
  };
}

/** `-c` settings for every Git call: no helper, hook, prompt, fsmonitor or submodule. */
export function baseConfig(): string[] {
  return [
    "credential.helper=", "core.askPass=", "core.hooksPath=/dev/null", "core.fsmonitor=false",
    "core.sshCommand=false", "submodule.recurse=false", "fetch.recurseSubmodules=false",
    "http.followRedirects=false",
  ].flatMap((c) => ["-c", c]);
}

/** The clone command: one shallow, bare, blob-filtered revision over the one allowed transport. */
export function cloneArgs(remote: string, target: string, template: string, protocol: "https" | "file"): string[] {
  return [
    ...baseConfig(), "-c", "protocol.allow=never", "-c", `protocol.${protocol}.allow=always`,
    "clone", "--bare", "--depth=1", "--single-branch", "--no-tags", "--no-recurse-submodules",
    `--filter=blob:limit=${MAX_FILE_BYTES / 1024}k`, `--template=${template}`, "--quiet", "--", remote, target,
  ];
}

/** A Git object command on the scratch repository, with every transport disabled. */
export function readArgs(gitDir: string, args: string[]): string[] {
  return [...baseConfig(), "-c", "protocol.allow=never", `--git-dir=${gitDir}`, ...args];
}

type Proc = { code: number | null; stdout: Buffer; stderr: string };

/**
 * Run one Git process in its own process group. `signal` kills the group (git and any
 * transport helper it started); the promise settles only after the process has exited.
 */
function runGit(
  git: string, args: string[], env: Record<string, string>, cwd: string, signal: AbortSignal,
  opts: { input?: string; maxStdout: number; onStdout?: (chunk: Buffer) => string | undefined },
): Promise<Proc> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const child = spawn(git, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
    const out: Buffer[] = [];
    let outBytes = 0;
    let err = "";
    let stopped: Error | undefined;
    const kill = () => { try { process.kill(-(child.pid as number), "SIGKILL"); } catch { /* already gone */ } };
    const onAbort = () => { stopped ??= signal.reason; kill(); };
    signal.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      if (stopped) return;
      const why = opts.onStdout?.(chunk);
      outBytes += chunk.length;
      if (why || outBytes > opts.maxStdout) { stopped = new Limit(why ?? "output limit reached"); kill(); return; }
      out.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => { if (err.length < 4096) err += chunk.toString("utf8"); });
    child.stdin.on("error", () => {});
    child.on("error", (e) => { stopped ??= e; });
    child.on("close", (code) => {
      signal.removeEventListener("abort", onAbort);
      if (stopped) reject(stopped);
      else resolve({ code, stdout: Buffer.concat(out), stderr: err });
    });
    child.stdin.end(opts.input ?? "");
  });
}

/** Bytes under `dir`, not following links. */
async function treeBytes(dir: string): Promise<number> {
  let total = 0;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += await treeBytes(p);
    else { try { total += (await lstat(p)).size; } catch { /* removed meanwhile */ } }
  }
  return total;
}

function real(path: string): string {
  try { return realpathSync(path); } catch { return path; }
}

/** Whether a candidate path is the protected path or lies under it. */
export function pathInside(candidate: string, protectedPath: string): boolean {
  const rel = relative(protectedPath, candidate);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

/** Resolve the checkout from the invocation directory with Git's ambient configuration stripped. */
async function checkoutRoot(git: string, base: string, signal: AbortSignal): Promise<string> {
  const env = gitEnv(join(base, "home"), base);
  const result = await runGit(git, [...baseConfig(), "rev-parse", "--show-toplevel"], env, process.cwd(), signal, { maxStdout: 4096 });
  const root = result.stdout.toString("utf8").trim();
  if (result.code !== 0 || !root || root.includes("\n")) {
    throw new Error("github_repo_read refused: could not resolve the current Git checkout");
  }
  return real(root);
}

/** A plain, short reason from Git's error output; never the output itself. */
function cloneFailure(stderr: string): string {
  if (/terminal prompts disabled|could not read Username|Authentication failed|authentication required/i.test(stderr)) {
    return "the repository is not public or does not exist (no credentials are used)";
  }
  if (/not found|does not appear to be a git repository|does not exist/i.test(stderr)) return "the repository was not found";
  if (/redirect/i.test(stderr)) return "the server answered with a redirect, which is not followed";
  if (/Could not resolve host|unable to access|Failed to connect|timed out/i.test(stderr)) return "github.com could not be reached";
  return "git could not clone it";
}

type Entry = { mode: string; type: string; oid: string; path: string };

function parseTree(stdout: Buffer): Entry[] {
  const entries: Entry[] = [];
  for (const record of stdout.toString("utf8").split("\0")) {
    if (!record) continue;
    const tab = record.indexOf("\t");
    const [mode, type, oid] = record.slice(0, tab).split(" ");
    entries.push({ mode, type, oid, path: record.slice(tab + 1) });
  }
  return entries;
}

/** README files at the top first, then by depth, then by path: a broad overview within the limits. */
function readOrder(a: Entry, b: Entry): number {
  const rank = (e: Entry) => (/^readme(\.|$)/i.test(e.path) ? 0 : 1);
  const depth = (e: Entry) => e.path.split("/").length;
  return rank(a) - rank(b) || depth(a) - depth(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/** Read bounded text from `repo`; throws with a reason on refusal, limit, timeout, cancellation or failure. */
export async function readRepository(repo: Repo, options: ReadOptions = {}, deps: RepoDeps = {}): Promise<Analysis> {
  const git = deps.git ?? "git";
  const protocol = deps.protocol ?? "https";
  const remote = (deps.remote ?? ((r: Repo) => r.cloneUrl))(repo);
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const requested = options.paths ?? [];

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error("timeout")); }, timeoutMs);
  const onCancel = () => controller.abort(new Error("cancelled"));
  if (options.signal?.aborted) onCancel();
  else options.signal?.addEventListener("abort", onCancel, { once: true });
  const signal = controller.signal;

  let scratch: string | undefined;
  try {
    const base = real(deps.scratchBase ?? tmpdir());
    const root = await checkoutRoot(git, base, signal);
    const outside = [process.cwd(), process.env.NOGG_SESSION_ROOT ?? "", root, ...(deps.outside ?? [])].filter(Boolean).map(real);
    for (const dir of outside) {
      if (pathInside(base, dir)) {
        throw new Error(`github_repo_read refused: the temporary directory ${base} lies inside ${dir}; set TMPDIR outside the checkout`);
      }
    }
    scratch = await mkdtemp(join(base, "nogg-repo-"));
    deps.onScratch?.(scratch);
    const home = join(scratch, "home");
    const template = join(scratch, "template");
    const gitDir = join(scratch, "repo.git");
    await mkdir(home, { mode: 0o700 });
    await mkdir(template, { mode: 0o700 });
    const env = gitEnv(home, base);

    // --- clone, measuring what arrives -----------------------------------
    let tooLarge: string | undefined;
    const poll = setInterval(() => {
      void treeBytes(gitDir).then((bytes) => {
        const why = receivedRefusal(bytes);
        if (why && !tooLarge) { tooLarge = why; controller.abort(new Limit(why)); }
      });
    }, deps.pollMs ?? 100);
    let clone: Proc;
    try {
      clone = await runGit(git, cloneArgs(remote, gitDir, template, protocol), env, scratch, signal, { maxStdout: 64 * 1024 });
    } finally {
      clearInterval(poll);
    }
    if (clone.code !== 0) throw new Error(`github_repo_read could not clone ${repo.canonical}: ${cloneFailure(clone.stderr)}`);
    const received = receivedRefusal(await treeBytes(gitDir));
    if (received) throw new Limit(received);

    // --- enumerate the revision's tree ------------------------------------
    const head = await runGit(git, readArgs(gitDir, ["rev-parse", "--verify", "HEAD^{commit}"]), env, scratch, signal, { maxStdout: 256 });
    const revision = head.stdout.toString("utf8").trim();
    if (head.code !== 0 || !/^[0-9a-f]{40,64}$/.test(revision)) throw new Error(`github_repo_read found no revision to read in ${repo.canonical}`);
    let count = 0;
    const tree = await runGit(git, readArgs(gitDir, ["ls-tree", "-r", "-z", "--full-tree", revision]), env, scratch, signal, {
      maxStdout: 64 * 1024 * 1024,
      onStdout: (chunk) => {
        for (const byte of chunk) if (byte === 0) count++;
        return treeRefusal(count);
      },
    });
    if (tree.code !== 0) throw new Error(`github_repo_read could not list the tree of ${repo.canonical}`);
    const entries = parseTree(tree.stdout);
    const treeLimit = treeRefusal(entries.length);
    if (treeLimit) throw new Limit(treeLimit);

    // --- size every candidate blob before reading any ---------------------
    const skipped: { path: string; why: string }[] = [];
    const skip = (path: string, why: string) => { if (skipped.length < SKIP_LISTED) skipped.push({ path, why }); };
    const candidates: Entry[] = [];
    for (const e of entries) {
      const decision = entryDecision(e, requested);
      if (!decision.read) { if (decision.reason) skip(e.path, decision.reason); continue; }
      candidates.push(e);
    }
    candidates.sort(readOrder);
    const sizes = new Map<string, number>();
    if (candidates.length) {
      const check = await runGit(git, readArgs(gitDir, ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"]), env, scratch, signal, {
        input: candidates.map((c) => c.oid).join("\n") + "\n",
        maxStdout: 16 * 1024 * 1024,
      });
      for (const line of check.stdout.toString("utf8").split("\n")) {
        const [oid, type, size] = line.split(" ");
        if (type === "blob" && /^\d+$/.test(size)) sizes.set(oid, Number(size));
      }
    }
    const used: Budget = { files: 0, bytes: 0 };
    const chosen: Entry[] = [];
    let limit: string | undefined;
    for (const c of candidates) {
      const decision = blobDecision(sizes.get(c.oid), used);
      if ("skip" in decision) { skip(c.path, decision.skip); continue; }
      if ("stop" in decision) { limit = decision.stop; break; }
      chosen.push(c);
      used.files++;
      used.bytes += sizes.get(c.oid) as number;
    }

    // --- read the chosen blobs, size-checked above ------------------------
    const files: RepoFile[] = [];
    if (chosen.length) {
      const batch = await runGit(git, readArgs(gitDir, ["cat-file", "--batch"]), env, scratch, signal, {
        input: chosen.map((c) => c.oid).join("\n") + "\n",
        maxStdout: MAX_TOTAL_BYTES + chosen.length * 128,
      });
      if (batch.code !== 0) throw new Error(`github_repo_read could not read the objects of ${repo.canonical}`);
      let at = 0;
      const buf = batch.stdout;
      for (const c of chosen) {
        const nl = buf.indexOf(0x0a, at);
        if (nl < 0) break;
        const [oid, type, size] = buf.subarray(at, nl).toString("utf8").split(" ");
        if (oid !== c.oid || type !== "blob") { skip(c.path, "not readable"); at = nl + 1; continue; }
        const n = Number(size);
        const text = blobText(buf.subarray(nl + 1, nl + 1 + n));
        at = nl + 1 + n + 1;
        if (text === undefined) skip(c.path, "binary content");
        else files.push({ path: c.path, text });
      }
    }
    return {
      repo,
      revision,
      entries: entries.length,
      listed: entries.slice(0, MAX_LISTED_PATHS).map((e) => e.path),
      files,
      skipped,
      limit,
    };
  } catch (err) {
    if (timedOut) throw new Error(`github_repo_read stopped after ${timeoutMs / 1000} s: time limit reached for ${repo.canonical}; the scratch copy was removed`);
    const reason = err instanceof Limit ? err : signal.reason instanceof Limit ? signal.reason : undefined;
    if (reason) throw new Error(`github_repo_read stopped: ${reason.message} in ${repo.canonical}; the scratch copy was removed`);
    if (signal.aborted) throw new Error("github_repo_read was cancelled; the scratch copy was removed");
    if (err instanceof Error && err.message.startsWith("github_repo_read")) throw err;
    const code = (err as { code?: unknown })?.code;
    throw new Error(`github_repo_read failed for ${repo.canonical}: ${typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : "unexpected error"}`);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onCancel);
    if (scratch) {
      try {
        await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
      } catch {
        // A fixed message: the outcome is replaced, so nothing read is returned beside a leftover copy.
        throw new Error("github_repo_read could not remove its scratch copy from the temporary directory; remove nogg-repo-* there by hand");
      }
    }
  }
}
