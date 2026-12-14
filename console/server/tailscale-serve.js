// Explicit, operator-managed Tailscale Serve mapping for the Console. The app always listens
// on loopback; this module owns only / on HTTPS port 443 and never invokes Funnel or reset.
import { appendAudit } from './audit.js';
import { readRecord, ServiceRefused, unitName, writeRecord } from './service.js';

export const SERVE_PATH = '/';
export const SERVE_PORT = 443;

export function tailnetHost(statusText) {
  let doc;
  try { doc = JSON.parse(statusText); } catch { return null; }
  const raw = doc?.Self?.DNSName;
  if (typeof raw !== 'string') return null;
  const host = raw.toLowerCase().replace(/\.$/, '');
  return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$/.test(host) ? host : null;
}

export function serveMapping(statusText, host, { requireHttps = true } = {}) {
  let doc;
  try { doc = JSON.parse(statusText); } catch { return { ok: false, reason: 'Tailscale Serve status is not valid JSON' }; }
  if (doc?.Funnel || doc?.Public) return { ok: false, reason: 'public Funnel exposure is reported; disable it in Tailscale before enabling the Console' };
  if (requireHttps && doc?.TCP?.[String(SERVE_PORT)]?.HTTPS !== true) {
    return { ok: false, reason: 'Tailscale HTTPS on port 443 is unavailable; enable tailnet HTTPS in Tailscale and try again' };
  }
  const entry = doc?.Web?.[`${host}:${SERVE_PORT}`];
  return { ok: true, handler: entry?.Handlers?.[SERVE_PATH] ?? null };
}

export function funnelIsPublic(statusText, host) {
  return String(statusText).split('\n').some((line) => line.includes(host) && /\bpublic\b/i.test(line));
}

async function call(ctx, args) {
  let result;
  try { result = await ctx.tailscale(args); } catch (error) {
    throw new ServiceRefused(`cannot run tailscale ${args.join(' ')}: ${error.message}`);
  }
  if (result.status !== 0) {
    const why = (result.stderr || result.stdout).trim() || `status ${result.status}`;
    throw new ServiceRefused(`tailscale ${args.join(' ')} failed: ${why}`);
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

function exactMapping(status, host, port) {
  const inspected = serveMapping(status, host, { requireHttps: false });
  if (!inspected.ok) throw new ServiceRefused(inspected.reason);
  const target = `http://127.0.0.1:${port}`;
  if (inspected.handler && inspected.handler.Proxy !== target) {
    throw new ServiceRefused(`refusing to replace ${host}:443${SERVE_PATH}; it already maps to another Serve target`);
  }
  return target;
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
  const before = await statusText(ctx);
  if (funnelIsPublic(await funnelText(ctx), host)) {
    throw new ServiceRefused(`refusing Tailscale Serve: ${host} is reported as public Funnel exposure; disable Funnel before enabling the Console`);
  }
  const target = exactMapping(before, host, record.port);
  const previous = record;
  const updated = { ...record, serveHost: host };
  writeRecord(ctx.stateDir, updated);
  try {
    await ctx.systemctl(['restart', unit]);
    await call(ctx, ['serve', '--bg', `--https=${SERVE_PORT}`, `--set-path=${SERVE_PATH}`, target]);
    const after = await statusText(ctx);
    const checked = serveMapping(after, host);
    if (!checked.ok || checked.handler?.Proxy !== target) {
      throw new ServiceRefused('Tailscale Serve did not report the expected HTTPS Console mapping; phone access was not enabled');
    }
    if (funnelIsPublic(await funnelText(ctx), host)) {
      throw new ServiceRefused(`refusing Tailscale Serve: ${host} is reported as public Funnel exposure`);
    }
    appendAudit(ctx.stateDir, { act: 'tailscale-serve-enable', class: gate.class, session: gate.name, address: host, port: SERVE_PORT }, { now: ctx.now });
  } catch (error) {
    try {
      const current = serveMapping(await statusText(ctx), host, { requireHttps: false });
      if (current.ok && current.handler?.Proxy === target) {
        await call(ctx, ['serve', `--https=${SERVE_PORT}`, `--set-path=${SERVE_PATH}`, 'off']);
      }
    } catch { /* keep the original refusal; never guess at a different Serve path */ }
    writeRecord(ctx.stateDir, previous);
    await ctx.systemctl(['restart', unit]);
    throw error;
  }
  ctx.out(`Enabled tailnet-only HTTPS at https://${host}/ -> ${target}; the application still listens on 127.0.0.1:${record.port}.`);
  return { host, target };
}

export async function tailscaleStatus(_options, ctx) {
  const record = readRecord(ctx.stateDir);
  if (!record?.serveHost) {
    ctx.out('Tailscale Serve for the Console is not enabled.');
    return { enabled: false };
  }
  const inspected = serveMapping(await statusText(ctx), record.serveHost);
  const publicFunnel = funnelIsPublic(await funnelText(ctx), record.serveHost);
  const target = `http://127.0.0.1:${record.port}`;
  const active = inspected.ok && inspected.handler?.Proxy === target && !publicFunnel;
  ctx.out(active
    ? `Console Tailscale Serve: enabled, verified HTTPS at https://${record.serveHost}/ -> ${target}; tailnet only.`
    : publicFunnel
      ? `Console Tailscale Serve: public Funnel exposure is reported for ${record.serveHost}; disable Funnel. No public exposure is configured by Nogging.`
      : `Console Tailscale Serve: configured for ${record.serveHost}, but the expected HTTPS mapping is unavailable or changed; no public fallback is used.`);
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
  const inspected = serveMapping(status, record.serveHost, { requireHttps: false });
  if (!inspected.ok) throw new ServiceRefused(inspected.reason);
  const target = `http://127.0.0.1:${record.port}`;
  if (inspected.handler && inspected.handler.Proxy !== target) {
    throw new ServiceRefused('the Console Serve path changed after setup; refusing to remove a mapping that no longer matches the recorded Console target');
  }
  if (inspected.handler) await call(ctx, ['serve', `--https=${SERVE_PORT}`, `--set-path=${SERVE_PATH}`, 'off']);
  const unit = unitName(ctx.root);
  const local = { ...record };
  delete local.serveHost;
  writeRecord(ctx.stateDir, local);
  const restarted = await ctx.systemctl(['restart', unit]);
  if (restarted.status !== 0) {
    throw new ServiceRefused(`the Console Serve mapping was removed, but systemctl --user restart ${unit} failed: ${(restarted.stderr || restarted.stdout).trim()}`);
  }
  appendAudit(ctx.stateDir, { act: 'tailscale-serve-disable', class: gate.class, session: gate.name, address: record.serveHost, port: SERVE_PORT }, { now: ctx.now });
  ctx.out(`Removed only the Console mapping https://${record.serveHost}/; unrelated Tailscale Serve paths remain.`);
  return true;
}
