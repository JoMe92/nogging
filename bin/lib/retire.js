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

// What each service wrote under its state directory, read from console/server/ and
// scripts/lib/dashboard_retired.py. `secret` and `record` are deleted once the unit is stopped;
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
      // Kept, the user's: audit.jsonl, chat-images/, planner*/, voice.json, chat-sends/,
      // started-sessions/ and anything else.
    ],
  },
  {
    key: 'dashboard',
    label: 'dashboard',
    unit: (slug) => `nogg-dashboard-${slug}.service`,
    state: '.nogging/state/dashboard',
    files: [
      // dashboard_retired.py Paths: the secret, the exposure consent and the control socket.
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
  if (r.status === 0) return { ok: true };
  const detail = `${r.stdout || ''}\n${r.stderr || ''}`;
  return { ok: false, detail, why: (r.stderr || r.stdout || '').trim().split('\n').pop() || `exit ${r.status}` };
}

// A unit the manager has never loaded cannot be running: `disable --now` refusing it as unknown
// is not a failure to stop it.
const UNIT_UNKNOWN = /not-found|not found|does not exist|not loaded/i;

// Every file below `abs` (relative, `/`-separated), each symbolic link reported in `links` and
// never followed.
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
    const stat = fs.lstatSync(childAbs);
    if (stat.isSymbolicLink()) links.push(childRel);
    else if (stat.isDirectory()) walk(childAbs, childRel, out, links);
    else out.push(childRel);
  }
}

function removeEmptyDirs(abs, keepRoot) {
  let entries;
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) if (entry.isDirectory()) removeEmptyDirs(path.join(abs, entry.name), false);
  if (keepRoot) return;
  try {
    if (fs.readdirSync(abs).length === 0) fs.rmdirSync(abs);
  } catch { /* kept */ }
}

// Retire one service. Appends to `result.lines`, `result.failures` and `result.operatorSteps`.
function retireService(service, ctx, env, result) {
  const dry = ctx.dryRun;
  const unitName = service.unit(ctx.slug);
  const unitDir = userUnitDir(env);
  const unitPath = unitDir && path.join(unitDir, unitName);
  let stopped = true; // false while this checkout's unit may still run

  let unitStat = null;
  try {
    unitStat = unitPath ? fs.lstatSync(unitPath) : null;
  } catch {
    unitStat = null;
  }
  if (unitStat && unitStat.isSymbolicLink()) {
    stopped = false;
    result.lines.push(`not followed: ${unitPath} is a symbolic link; check where it points, then ` +
      `\`systemctl --user disable --now ${unitName}\``);
    result.failures.push(`systemctl --user disable --now ${unitName}`);
  } else if (unitStat && unitStat.isFile()) {
    const text = fs.readFileSync(unitPath, 'utf8');
    if (!namesCheckout(text, ctx.targetRoot)) {
      result.lines.push(`left alone: ${unitPath} names ${unitWorkdir(text) || 'no working directory'}, not this checkout`);
    } else if (dry) {
      result.lines.push(`would stop, disable and delete ${unitName} (${unitPath})`);
    } else {
      const stop = systemctl(['disable', '--now', unitName], env);
      if (!stop.ok && !(stop.detail && UNIT_UNKNOWN.test(stop.detail))) {
        stopped = false;
        const command = `systemctl --user disable --now ${unitName}`;
        result.failures.push(command);
        result.lines.push(`FAILED: \`${command}\` (${stop.why}); ${unitPath} and the ${service.label} secrets are kept`);
      } else {
        fs.rmSync(unitPath, { force: true });
        const reload = systemctl(['daemon-reload'], env);
        result.lines.push(`stopped, disabled and deleted ${unitName} (${unitPath})`);
        if (!reload.ok) {
          result.failures.push('systemctl --user daemon-reload');
          result.lines.push(`FAILED: \`systemctl --user daemon-reload\` (${reload.why})`);
        }
      }
    }
  }

  const stateAbs = path.join(ctx.targetRoot, service.state);
  let stateStat = null;
  try {
    stateStat = fs.lstatSync(stateAbs);
  } catch {
    stateStat = null;
  }
  if (!stateStat) return;
  if (stateStat.isSymbolicLink() || !stateStat.isDirectory()) {
    result.lines.push(`not followed: ${service.state} is ${stateStat.isSymbolicLink() ? 'a symbolic link' : 'not a directory'}; nothing in it was read or deleted`);
    return;
  }
  const files = [];
  const links = [];
  walk(stateAbs, '', files, links);
  for (const rel of links) result.lines.push(`not followed: ${service.state}/${rel} is a symbolic link; kept`);
  const kept = [];
  for (const rel of files) {
    const kind = classify(service.key, rel);
    const shown = `${service.state}/${rel}`;
    if (kind === 'kept') {
      kept.push(shown);
      continue;
    }
    if (rel === 'service.json') {
      try {
        const command = tailscaleOffCommand(fs.readFileSync(path.join(stateAbs, rel), 'utf8'));
        if (command) result.operatorSteps.push(command);
      } catch { /* unreadable: names nothing */ }
    }
    if (!stopped) {
      kept.push(`${shown} (${kind}, kept while the unit may still run)`);
      continue;
    }
    if (dry) {
      result.lines.push(`would delete ${shown} (${kind})`);
      continue;
    }
    fs.rmSync(path.join(stateAbs, rel), { force: true });
    result.lines.push(`deleted ${shown} (${kind})`);
  }
  for (const shown of kept) result.lines.push(`kept ${shown}`);
  if (!dry && stopped) removeEmptyDirs(stateAbs, kept.length > 0 || links.length > 0);
}

// Retire both services for ctx.targetRoot. Sets ctx.retirement = { lines, failures,
// operatorSteps }; prints nothing itself (report.js renders it).
function retireServices(ctx, env = process.env) {
  const result = { lines: [], failures: [], operatorSteps: [] };
  for (const service of SERVICES) retireService(service, ctx, env, result);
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
