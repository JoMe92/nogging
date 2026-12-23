'use strict';

// Retires the Console and dashboard services that an earlier release installed for the target
// checkout (t3-remove-console, Decision 2). The 4.0 installer carries this itself, because the
// `nogg console` and `nogg dashboard` commands that could stop the services are gone.
//
// For each of `nogg-console-<slug>.service` and `nogg-dashboard-<slug>.service` in the user unit
// directory: a unit whose WorkingDirectory= names this checkout is stopped and disabled
// (`systemctl --user disable --now`), its file is deleted and the user manager reloaded. Only then
// are the secrets and service records under `.nogging/state/<service>/` deleted; every other file
// there may be the user's and is kept and listed. A unit that cannot be stopped keeps its file and
// the secrets, and the exact command is reported so the run can exit non-zero. A Tailscale Serve
// mapping is the operator's host configuration: its `tailscale serve … off` command is printed,
// `tailscale` never runs. No symbolic link is followed or deleted. With nothing installed the
// retirement prints nothing and runs nothing.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SYSTEMCTL_TIMEOUT_MS = 60000;
const DEFAULT_SERVE_PORT = 8443;

// What each service wrote under its state directory, read from the 3.x console/server/ and
// scripts/lib/dashboard_retired.py (both removed in 4.0). `secret` and `record` are deleted once the unit is stopped;
// any other path is kept. Patterns match the path relative to the state directory.
const SERVICES = [
  {
    key: 'console',
    label: 'Console',
    unit: (slug) => `nogg-console-${slug}.service`,
    state: '.nogging/state/console',
    files: [
      // secret.js: the signing secret, written through a temporary file renamed into place.
      [/^secret$/, 'secret'],
      [/^\.secret\.[^/]*\.tmp$/, 'secret'],
      // login-codes.js and grants.js: one-time login codes and the chat-send grants.
      [/^login-codes\//, 'secret'],
      [/^grants\//, 'secret'],
      // notifications/push.js: the host's VAPID private key.
      [/^notifications\/vapid\.json$/, 'secret'],
      // service.js: the recorded address (and Tailscale mapping) that `service run` serves.
      [/^service\.json$/, 'record'],
      [/^\.service\.json\.[^/]*\.tmp$/, 'record'],
      // build-info.js: the build the running service serves.
      [/^served-build\.json$/, 'record'],
      [/^\.served-build\.json\.[^/]*\.tmp$/, 'record'],
      // pi-search.js: the host broker's socket.
      [/^pi-search\.sock$/, 'record'],
      // planner/owner.js and notifications/subscriptions.js: the device-key and pairing-code
      // verifiers and the push subscriptions with their keys.
      [/^planner\/devices\//, 'secret'],
      [/^planner\/pairing\//, 'secret'],
      [/^planner\/owners\/[^/]+\/push\//, 'secret'],
      // Kept, the user's: audit.jsonl, chat-images/, the planning conversations under planner*/,
      // voice.json, chat-sends/, started-sessions/ and anything else.
    ],
  },
  {
    key: 'dashboard',
    label: 'dashboard',
    unit: (slug) => `nogg-dashboard-${slug}.service`,
    state: '.nogging/state/dashboard',
    files: [
      // The 3.x dashboard_retired.py Paths: the secret, the exposure consent and the control socket.
      [/^secret$/, 'secret'],
      [/^consent\.json$/, 'record'],
      [/^control\.sock$/, 'record'],
      // Kept: audit.jsonl.
    ],
  },
];

// `secret`, `record` or `kept` for a path (relative to its state directory, `/`-separated).
function classify(serviceKey, rel) {
  const service = SERVICES.find((s) => s.key === serviceKey);
  if (!service) throw new Error(`unknown retired service: ${serviceKey}`);
  for (const [pattern, kind] of service.files) if (pattern.test(rel)) return kind;
  return 'kept';
}

// The user unit directory: $XDG_CONFIG_HOME/systemd/user, else ~/.config/systemd/user. Null
// when neither is an absolute path.
function userUnitDir(env = process.env) {
  if (env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)) return path.join(env.XDG_CONFIG_HOME, 'systemd', 'user');
  if (env.HOME && path.isAbsolute(env.HOME)) return path.join(env.HOME, '.config', 'systemd', 'user');
  return null;
}

// The WorkingDirectory= a unit file names, unescaped (`%%` is `%`), or null.
function unitWorkdir(text) {
  let found = null;
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\s*WorkingDirectory\s*=\s*(.*?)\s*$/);
    if (m) found = m[1];
  }
  if (found == null || found === '') return null;
  return found.replace(/^-/, '').replace(/%%/g, '%');
}

function realOrResolved(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

// Whether a unit file's text names `targetRoot` as its working directory.
function namesCheckout(text, targetRoot) {
  const workdir = unitWorkdir(text);
  if (!workdir || !path.isAbsolute(workdir)) return false;
  return path.resolve(workdir) === path.resolve(targetRoot) || realOrResolved(workdir) === realOrResolved(targetRoot);
}

// The operator's command that ends the Tailscale Serve mapping a Console service record names,
// or null. The record is read only as data: a malformed one names nothing.
function tailscaleOffCommand(recordText) {
  let record;
  try {
    record = JSON.parse(recordText);
  } catch {
    return null;
  }
  if (!record || typeof record !== 'object' || typeof record.serveHost !== 'string' || !record.serveHost) return null;
  const port = record.servePort === undefined ? DEFAULT_SERVE_PORT : record.servePort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return `tailscale serve --https=${port} --set-path=/ off`;
}

function systemctl(args, env) {
  const r = spawnSync('systemctl', ['--user', ...args], {
    encoding: 'utf8', env, timeout: SYSTEMCTL_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.error) return { ok: false, why: r.error.code === 'ENOENT' ? 'systemctl is not installed' : r.error.message };
  if (r.status === 0) return { ok: true, stdout: r.stdout || '' };
  const detail = `${r.stdout || ''}\n${r.stderr || ''}`;
  return { ok: false, detail, stdout: r.stdout || '', why: (r.stderr || r.stdout || '').trim().split('\n').pop() || `exit ${r.status}` };
}

// `systemctl --user is-active` after `disable --now`: only an answer that the unit runs no more
// counts as stopped. `active`, `activating`, `deactivating`, `reloading` or no answer do not.
const STOPPED_STATES = new Set(['inactive', 'failed', 'unknown']);
function confirmStopped(unitName, env) {
  const r = systemctl(['is-active', unitName], env);
  const answer = (r.stdout || '').trim().split('\n').pop() || '';
  return { stopped: STOPPED_STATES.has(answer), answer: answer || r.why || 'no answer' };
}

// A unit the manager has never loaded cannot be running: `disable --now` refusing this very
// unit as unknown is not a failure to stop it. Any other refusal is.
function unitUnknown(detail, unitName) {
  const name = unitName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`unit(?: file)? ${name}\\.? (?:does not exist|not found|not loaded|could not be found)`, 'i').test(detail || '');
}

// Every file below `abs` (relative, `/`-separated), each symbolic link reported in `links` and
// never followed. An entry that vanishes while it is read is skipped.
function walk(abs, rel, out, links) {
  let entries;
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const childAbs = path.join(abs, entry.name);
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    let stat;
    try {
      stat = fs.lstatSync(childAbs);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) links.push(childRel);
    else if (stat.isDirectory()) walk(childAbs, childRel, out, links);
    else out.push(childRel);
  }
}

// Remove the directories the retirement emptied: each one on the way from a deleted file up to
// and including the state directory, while it is empty. A directory of the user's that held no
// deleted file is never touched, even when it is empty.
function removeEmptiedDirs(stateAbs, deletedRels) {
  const dirs = new Set();
  for (const rel of deletedRels) {
    for (let dir = path.dirname(rel); dir !== '.'; dir = path.dirname(dir)) dirs.add(dir);
  }
  const ordered = [...dirs].sort((x, y) => y.split('/').length - x.split('/').length);
  for (const dir of [...ordered, '.']) {
    if (dir === '.' && !deletedRels.length) break;
    const abs = dir === '.' ? stateAbs : path.join(stateAbs, dir);
    try {
      if (fs.readdirSync(abs).length === 0) fs.rmdirSync(abs);
    } catch { /* kept */ }
  }
}

// Kept files, one line per top-level file and one per top-level directory with its count.
function keptLines(state, kept) {
  const groups = new Map();
  for (const rel of kept) {
    const slash = rel.indexOf('/');
    const key = slash < 0 ? rel : `${rel.slice(0, slash)}/`;
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  return [...groups].map(([key, n]) => (key.endsWith('/')
    ? `kept ${state}/${key} (${n} file${n === 1 ? '' : 's'}, yours)`
    : `kept ${state}/${key} (yours)`));
}

// Stop, disable and delete this checkout's unit. Returns false while a unit that may use this
// checkout's state may still run: then the secrets and records stay.
function retireUnit(service, ctx, env, result) {
  const unitName = service.unit(ctx.slug);
  const unitDir = userUnitDir(env);
  const unitPath = unitDir && path.join(unitDir, unitName);
  const command = `systemctl --user disable --now ${unitName}`;
  if (!unitPath) return true;
  let stat;
  try {
    stat = fs.lstatSync(unitPath);
  } catch (error) {
    // Only a missing file or a missing directory on the way means there is no unit.
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return true;
    result.failures.push(command);
    result.lines.push(`FAILED: cannot look at ${unitPath} (${error.code || error.message}); this checkout's ${service.label} secrets are kept`);
    return false;
  }
  if (!(stat.isFile() || stat.isSymbolicLink())) return true;
  const link = stat.isSymbolicLink();
  let text;
  try {
    // A link (as `systemctl --user link` makes) is read to see whose unit it is; it is never
    // followed to delete or change anything.
    text = fs.readFileSync(unitPath, 'utf8');
  } catch (error) {
    if (link && error.code === 'ENOENT') {
      // systemctl disable does not remove a link whose target is gone; removing it does.
      result.failures.push(`rm ${unitPath}`);
      result.lines.push(`FAILED: ${unitPath} is a dangling symbolic link; check that ${unitName} no longer runs, then remove the link with \`rm ${unitPath}\`; this checkout's ${service.label} secrets are kept`);
      return false;
    }
    result.failures.push(command);
    result.lines.push(`FAILED: cannot read ${unitPath}${link ? ', a symbolic link,' : ''} (${error.code || error.message}); ` +
      `check whose unit it is; this checkout's ${service.label} secrets are kept`);
    return false;
  }
  if (!namesCheckout(text, ctx.targetRoot)) {
    // Not this checkout's unit: no systemctl call, the file stays. It may still be this checkout's
    // service started from where the checkout was before it moved, so the secrets stay too.
    const workdir = unitWorkdir(text);
    result.lines.push(`left alone: ${unitPath} names ${workdir || 'no working directory'}, not this checkout`);
    if (workdir && path.isAbsolute(workdir) && !fs.existsSync(workdir)) {
      result.checkSteps.push(`${unitPath} names ${workdir}, which no longer exists: the checkout may have been moved. ` +
        `Check it, then run \`${command}\`, delete ${unitPath} and run \`${ctx.command || 'update'}\` again.`);
    }
    return false;
  }
  if (ctx.dryRun) {
    result.lines.push(`would stop, disable and delete ${unitName} (${unitPath})`);
    return true;
  }
  const stop = systemctl(['disable', '--now', unitName], env);
  if (!stop.ok && !unitUnknown(stop.detail, unitName)) {
    result.failures.push(command);
    result.lines.push(`FAILED: \`${command}\` (${stop.why}); ${unitPath} and the ${service.label} secrets are kept`);
    return false;
  }
  const state = confirmStopped(unitName, env);
  if (!state.stopped) {
    result.failures.push(command);
    result.lines.push(`FAILED: ${unitName} is not confirmed stopped (\`systemctl --user is-active ${unitName}\`: ${state.answer}); ` +
      `${unitPath} and the ${service.label} secrets are kept`);
    return false;
  }
  let deleted = true;
  try {
    fs.rmSync(unitPath, { force: true });
  } catch (error) {
    deleted = false;
    result.failures.push(`rm -f ${unitPath}`);
    result.lines.push(`FAILED: ${unitName} is stopped and disabled, but ${unitPath} could not be deleted (${error.code || error.message})`);
  }
  const reload = systemctl(['daemon-reload'], env);
  if (deleted) result.lines.push(`stopped, disabled and deleted ${unitName} (${unitPath})`);
  if (!reload.ok) {
    result.failures.push('systemctl --user daemon-reload');
    result.lines.push(`FAILED: \`systemctl --user daemon-reload\` (${reload.why})`);
  }
  return true;
}

// Retire one service. Appends to `result.lines`, `result.failures` and `result.operatorSteps`.
function retireService(service, ctx, env, result) {
  const dry = ctx.dryRun;
  const before = result.lines.length;
  const stopped = retireUnit(service, ctx, env, result);

  const stateAbs = path.join(ctx.targetRoot, service.state);
  let stateStat = null;
  try {
    stateStat = fs.lstatSync(stateAbs);
  } catch {
    stateStat = null;
  }
  if (!stateStat) return;
  const behindLink = stateStat.isDirectory() &&
    realOrResolved(stateAbs) !== path.join(realOrResolved(ctx.targetRoot), service.state);
  if (stateStat.isSymbolicLink() || !stateStat.isDirectory() || behindLink) {
    const what = stateStat.isSymbolicLink() ? 'is a symbolic link' : behindLink ? 'lies behind a symbolic link' : 'is not a directory';
    result.lines.push(`not followed: ${service.state} ${what}; nothing in it was read or deleted`);
    return;
  }
  const files = [];
  const links = [];
  walk(stateAbs, '', files, links);
  for (const rel of links) result.lines.push(`not followed: ${service.state}/${rel} is a symbolic link; kept`);
  const kept = [];
  const deleted = [];
  for (const rel of files) {
    const kind = classify(service.key, rel);
    const shown = `${service.state}/${rel}`;
    if (kind === 'kept') {
      kept.push(rel);
      continue;
    }
    if (rel === 'service.json') {
      try {
        const command = tailscaleOffCommand(fs.readFileSync(path.join(stateAbs, rel), 'utf8'));
        if (command) result.operatorSteps.push(command);
      } catch { /* unreadable: names nothing */ }
    }
    if (!stopped) {
      result.lines.push(`kept ${shown} (${kind}, while the unit may still run)`);
      continue;
    }
    if (dry) {
      result.lines.push(`would delete ${shown} (${kind})`);
      continue;
    }
    try {
      fs.rmSync(path.join(stateAbs, rel), { force: true });
      deleted.push(rel);
      result.lines.push(`deleted ${shown} (${kind})`);
    } catch (error) {
      result.failures.push(`rm -f ${path.join(stateAbs, rel)}`);
      result.lines.push(`FAILED: cannot delete ${shown} (${kind}; ${error.code || error.message})`);
    }
  }
  // The user's files are listed with what this run did; once nothing is left to retire, a later
  // run prints nothing (doctor still notes them).
  if (result.lines.length > before) result.lines.push(...keptLines(service.state, kept));
  if (!dry) removeEmptiedDirs(stateAbs, deleted);
}

// Retire both services for ctx.targetRoot. Sets ctx.retirement = { lines, failures (commands
// whose failure fails the run), operatorSteps (Tailscale commands), checkSteps (operator steps
// that do not fail it) }; prints nothing itself (report.js renders it).
function retireServices(ctx, env = process.env) {
  const result = { lines: [], failures: [], operatorSteps: [], checkSteps: [] };
  for (const service of SERVICES) retireService(service, ctx, env, result);
  for (const step of result.checkSteps) result.lines.push(`operator step: ${step}`);
  for (const command of result.operatorSteps) {
    result.lines.push(`operator step: the Console's Tailscale Serve mapping stays until you run \`${command}\``);
  }
  ctx.retirement = result;
  return result;
}

module.exports = {
  SERVICES,
  classify,
  userUnitDir,
  unitWorkdir,
  namesCheckout,
  tailscaleOffCommand,
  retireServices,
};
