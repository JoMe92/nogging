// Explicit, operator-managed Tailscale Serve mapping for the Console. The app always listens
// on loopback; this module owns only / on its recorded HTTPS port and never invokes Funnel or reset.
import { appendAudit } from './audit.js';
import { DEFAULT_SERVE_PORT, readRecord, ServiceRefused, unitName, writeRecord } from './service.js';

export const SERVE_PATH = '/';
export const SERVE_PORT = DEFAULT_SERVE_PORT;

export function tailnetHost(statusText) {
  let doc;
  try { doc = JSON.parse(statusText); } catch { return null; }
  const raw = doc?.Self?.DNSName;
  if (typeof raw !== 'string') return null;
  const host = raw.toLowerCase().replace(/\.$/, '');
  return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/.test(host) ? host : null;
}

export function serveMapping(statusText, host, { port = SERVE_PORT, requireHttps = true, allowPublic = false } = {}) {
  let doc;
  try { doc = JSON.parse(statusText); } catch { return { ok: false, reason: 'Tailscale Serve status is not valid JSON' }; }
  if (isObject(doc) && Object.keys(doc).length === 0) {
    return requireHttps
      ? { ok: false, reason: `Tailscale HTTPS on port ${port} is unavailable; enable tailnet HTTPS in Tailscale and try again` }
      : { ok: true, handler: null, existed: false, funnelEnabled: false };
  }
  if (!isObject(doc) || !isObject(doc.TCP) || !isObject(doc.Web)
    || (doc.AllowFunnel !== undefined && !isObject(doc.AllowFunnel))) {
    return { ok: false, reason: 'Tailscale Serve status has an unrecognized format' };
  }
  const hostPort = `${host}:${port}`;
  if (doc.AllowFunnel?.[hostPort] === true && !allowPublic) {
    return { ok: false, reason: `public Funnel is enabled for ${hostPort}; disable Funnel before enabling the Console` };
  }
  if (doc.AllowFunnel && Object.values(doc.AllowFunnel).some((value) => typeof value !== 'boolean')) {
    return { ok: false, reason: 'Tailscale Serve AllowFunnel status has an unrecognized format' };
  }
  if (requireHttps && doc?.TCP?.[String(port)]?.HTTPS !== true) {
    return { ok: false, reason: `Tailscale HTTPS on port ${port} is unavailable; enable tailnet HTTPS in Tailscale and try again` };
  }
  const entry = doc.Web[hostPort];
  if (entry !== undefined && (!isObject(entry) || !isObject(entry.Handlers))) {
    return { ok: false, reason: 'Tailscale Serve status has an unrecognized handler format' };
  }
  const handler = entry?.Handlers?.[SERVE_PATH] ?? null;
  if (handler !== null && (!isObject(handler) || typeof handler.Proxy !== 'string')) {
    return { ok: false, reason: 'Tailscale Serve root mapping has an unrecognized format' };
  }
  return { ok: true, handler, existed: handler !== null, funnelEnabled: doc.AllowFunnel?.[hostPort] === true };
}

export function parseFunnelStatus(statusText, host, port = SERVE_PORT) {
  const text = String(statusText).trim();
  if (/^no serve config(?:uration)?\.?$/i.test(text)) return { ok: true, public: false };
  const entries = [];
  for (const line of text.split('\n')) {
    const match = line.trim().match(/^https:\/\/([^\s/]+)\s+\((Funnel on|tailnet only)\)$/i);
    if (match) {
      let authority;
      try { authority = new URL(match[0].split(/\s+/, 1)[0]).host.toLowerCase(); } catch { return { ok: false, public: true }; }
      if (!authority.includes(':')) authority = `${authority}:443`;
      entries.push({ authority, public: /^funnel on$/i.test(match[2]) });
    }
  }
  if (entries.length === 0) return { ok: false, public: true };
  return { ok: true, public: entries.some((entry) => entry.authority === `${host.toLowerCase()}:${port}` && entry.public) };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

async function call(ctx, args) {
  let result;
  try { result = await ctx.tailscale(args); } catch {
    throw new ServiceRefused(`cannot run tailscale ${args[0]}: the CLI is unavailable or did not respond`);
  }
  if (result.status !== 0) {
    const detail = `${result.stderr ?? ''} ${result.stdout ?? ''}`.toLowerCase();
    const summary = /permission|access denied|config denied/.test(detail) ? 'permission was denied; run `sudo tailscale set --operator=$USER` as an operator'
      : /https|certificate|\bcert\b/.test(detail) ? 'tailnet HTTPS is unavailable'
        : /not logged in|not connected|stopped|authentication/.test(detail) ? 'Tailscale is not connected or authenticated'
          : result.status === null ? 'the CLI is unavailable or timed out' : `the command exited with status ${result.status}`;
    throw new ServiceRefused(`tailscale ${args[0]} ${args[1]} failed: ${summary}`);
  }
  return result.stdout;
}

async function statusText(ctx) { return call(ctx, ['serve', 'status', '--json']); }
async function funnelText(ctx) { return call(ctx, ['funnel', 'status']); }
async function expectedHost(ctx) {
  const host = tailnetHost(await call(ctx, ['status', '--json']));
  if (!host) throw new ServiceRefused('Tailscale is unavailable or has no verified *.ts.net node name; start Tailscale and confirm tailnet DNS before enabling phone access');
  return host;
}

async function admit(ctx, command) {
  let gate;
  try { gate = await ctx.gate(); } catch (error) { gate = { ok: false, reason: error.message }; }
  if (!gate.ok) throw new ServiceRefused(`refusing ${command}: ${gate.reason}`);
  if (gate.class === 'operator' && !ctx.isTTY) {
    throw new ServiceRefused(`refusing ${command}: standard output is not a terminal; run it at your own login terminal`);
  }
  return gate;
}

function exactMapping(status, host, port, servePort) {
  const inspected = serveMapping(status, host, { port: servePort, requireHttps: false });
  if (!inspected.ok) throw new ServiceRefused(inspected.reason);
  const target = `http://127.0.0.1:${port}`;
  if (inspected.handler && inspected.handler.Proxy !== target) {
    throw new ServiceRefused(`refusing to replace ${host}:${servePort}${SERVE_PATH}; it already maps to ${inspected.handler.Proxy}`);
  }
  return { target, existed: inspected.existed };
}

export async function tailscaleEnable(_options, ctx) {
  const command = '`nogg console service tailscale enable`';
  const gate = await admit(ctx, command);
  const record = readRecord(ctx.stateDir);
  if (!record || record.bind !== '127.0.0.1') {
    throw new ServiceRefused('refusing Tailscale Serve: first enable the Console service on 127.0.0.1 so its application listener stays on loopback');
  }
  const unit = unitName(ctx.root);
  const state = await ctx.systemctl(['is-active', unit]);
  if (state.stdout.trim() !== 'active') throw new ServiceRefused('refusing Tailscale Serve: the loopback Console service is not active');
  const host = await expectedHost(ctx);
  const servePort = record.servePort ?? SERVE_PORT;
  const before = await statusText(ctx);
  const funnel = parseFunnelStatus(await funnelText(ctx), host, servePort);
  if (!funnel.ok) throw new ServiceRefused('cannot verify Tailscale Funnel status; refusing to enable phone access');
  if (funnel.public) throw new ServiceRefused(`refusing Tailscale Serve: ${host}:${servePort} is reported as public Funnel exposure; disable Funnel before enabling the Console`);
  const { target, existed: mappingExisted } = exactMapping(before, host, record.port, servePort);
  const previous = record;
  const updated = { ...record, serveHost: host, servePort };
  writeRecord(ctx.stateDir, updated);
  try {
    await ctx.systemctl(['restart', unit]);
    await call(ctx, ['serve', '--bg', `--https=${servePort}`, `--set-path=${SERVE_PATH}`, target]);
    const after = await statusText(ctx);
    const checked = serveMapping(after, host, { port: servePort });
    if (!checked.ok || checked.handler?.Proxy !== target) {
      throw new ServiceRefused('Tailscale Serve did not report the expected HTTPS Console mapping; phone access was not enabled');
    }
    const afterFunnel = parseFunnelStatus(await funnelText(ctx), host, servePort);
    if (!afterFunnel.ok || afterFunnel.public) {
      throw new ServiceRefused(`refusing Tailscale Serve: ${host} is reported as public Funnel exposure`);
    }
    appendAudit(ctx.stateDir, { act: 'tailscale-serve-enable', class: gate.class, session: gate.name, address: host, port: servePort }, { now: ctx.now });
  } catch (error) {
    if (!mappingExisted) {
      try {
        const current = serveMapping(await statusText(ctx), host, { port: servePort, requireHttps: false, allowPublic: true });
        if (current.ok && current.handler?.Proxy === target) {
          await call(ctx, ['serve', `--https=${servePort}`, `--set-path=${SERVE_PATH}`, 'off']);
        }
      } catch { /* keep the original refusal; never guess at a different or pre-existing Serve path */ }
    }
    writeRecord(ctx.stateDir, previous);
    await ctx.systemctl(['restart', unit]);
    throw error;
  }
  ctx.out(`Enabled tailnet-only HTTPS at https://${host}:${servePort}/ -> ${target}; the application still listens on 127.0.0.1:${record.port}.`);
  return { host, target };
}

export async function tailscaleStatus(_options, ctx) {
  const record = readRecord(ctx.stateDir);
  if (!record?.serveHost) {
    ctx.out('Tailscale Serve for the Console is not enabled.');
    return { enabled: false };
  }
  const servePort = record.servePort ?? SERVE_PORT;
  const inspected = serveMapping(await statusText(ctx), record.serveHost, { port: servePort, allowPublic: true });
  const funnel = parseFunnelStatus(await funnelText(ctx), record.serveHost, servePort);
  if (!funnel.ok) {
    ctx.out(`Console Tailscale Serve: cannot parse Funnel status for ${record.serveHost}:${servePort}; exposure state is unknown.`);
    return { enabled: false, publicFunnel: true, host: record.serveHost };
  }
  const publicFunnel = funnel.public || inspected.funnelEnabled;
  const target = `http://127.0.0.1:${record.port}`;
  const active = inspected.ok && inspected.handler?.Proxy === target && !publicFunnel;
  ctx.out(active
    ? `Console Tailscale Serve: enabled, verified HTTPS at https://${record.serveHost}:${servePort}/ -> ${target}; tailnet only.`
    : publicFunnel
      ? `Console Tailscale Serve: public Funnel exposure is reported for ${record.serveHost}:${servePort}; disable Funnel. No public exposure is configured by Nogging.`
      : `Console Tailscale Serve: configured for ${record.serveHost}:${servePort}, but the expected HTTPS mapping is unavailable or changed; no public fallback is used.`);
  return { enabled: active, publicFunnel, host: record.serveHost, target };
}

export async function tailscaleDisable(_options, ctx) {
  const command = '`nogg console service tailscale disable`';
  const gate = await admit(ctx, command);
  const record = readRecord(ctx.stateDir);
  if (!record?.serveHost) {
    ctx.out('Tailscale Serve for the Console is not enabled; nothing to remove.');
    return false;
  }
  const status = await statusText(ctx);
  const servePort = record.servePort ?? SERVE_PORT;
  const inspected = serveMapping(status, record.serveHost, { port: servePort, requireHttps: false });
  if (!inspected.ok) throw new ServiceRefused(inspected.reason);
  const target = `http://127.0.0.1:${record.port}`;
  if (inspected.handler && inspected.handler.Proxy !== target) {
    throw new ServiceRefused('the Console Serve path changed after setup; refusing to remove a mapping that no longer matches the recorded Console target');
  }
  if (inspected.handler) await call(ctx, ['serve', `--https=${servePort}`, `--set-path=${SERVE_PATH}`, 'off']);
  const unit = unitName(ctx.root);
  const local = { ...record };
  delete local.serveHost;
  writeRecord(ctx.stateDir, local);
  const restarted = await ctx.systemctl(['restart', unit]);
  if (restarted.status !== 0) {
    throw new ServiceRefused(`the Console Serve mapping was removed, but systemctl --user restart ${unit} failed: ${(restarted.stderr || restarted.stdout).trim()}`);
  }
  appendAudit(ctx.stateDir, { act: 'tailscale-serve-disable', class: gate.class, session: gate.name, address: record.serveHost, port: servePort }, { now: ctx.now });
  ctx.out(`Removed only the Console mapping https://${record.serveHost}:${servePort}/; unrelated Tailscale Serve paths remain.`);
  return true;
}
