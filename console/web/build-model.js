// Which Console am I looking at (workspace-delivery-trust Decision 3), as a pure model: the page's
// own build digest, the answer of /api/v1/build and the verdict they make. No DOM and no fetch.
// A page, a service, the installed files and the CLI can each be a different build; "unknown" is
// its own state and is never read as "current", and an unknown latest release is never read as
// "up to date". The view (views/settings-build.js) puts every string in as text.

import { message as t } from './messages.js';

export const BUILD_META = 'nogging-console-build';
const ID = /^[0-9a-f]{12}$/;

const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const id = (value) => (typeof value === 'string' && ID.test(value) ? value : null);
const version = (value) => (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/.test(value) ? value : null);

/** The digest the loaded document carries, or null (an older service stamped no page). */
export function pageBuildId(doc) {
  return id(doc?.querySelector?.(`meta[name="${BUILD_META}"]`)?.getAttribute('content'));
}

const short = (value) => (value ? value : t('common.unknown'));
const pageRow = (page) => ({ label: t('bld.thisPage'), value: page ? t('bld.build', { id: page }) : t('bld.pageUnknown') });

/**
 * What the diagnostics row shows.
 * @param {{pageId: string | null, read: {state: 'ok' | 'login' | 'old-server' | 'offline', data?: object, fetchedAt?: string | null, stale?: boolean}}} input
 * @returns {{state: string, tone: 'success' | 'info' | 'warning' | 'danger', headline: string, rows: {label: string, value: string}[],
 *            guidance: string[], reload: boolean}}
 */
export function diagnose({ pageId, read }) {
  const page = id(pageId);
  const rows = [pageRow(page)];
  if (read.state === 'login') {
    return { state: 'login', tone: 'warning', headline: t('bld.login'), rows, reload: false,
      guidance: [t('bld.loginNext')] };
  }
  if (read.state === 'old-server') {
    return { state: 'old-server', tone: 'warning', reload: false,
      headline: t('bld.oldServer'),
      rows,
      guidance: [t('bld.oldServerNext')] };
  }
  if (read.state !== 'ok') {
    return { state: 'offline', tone: 'warning', reload: false,
      headline: read.data ? t('bld.offlineLast') : t('bld.offline'),
      rows: read.data ? rowsOf(page, asObject(read.data)) : rows,
      guidance: [t('bld.offlineNext')] };
  }
  const data = asObject(read.data);
  const service = asObject(data.service);
  const cli = asObject(data.cli);
  const files = asObject(data.installed_files);
  const serviceId = id(service.build_id);
  const serviceVersion = version(service.version);
  const cliVersion = version(cli.version);
  const filesId = id(files.build_id);

  const stalePage = page !== null && serviceId !== null && page !== serviceId;
  const versionsDiffer = serviceVersion !== null && cliVersion !== null && serviceVersion !== cliVersion;
  const filesDiffer = serviceId !== null && filesId !== null && serviceId !== filesId;
  const staleService = versionsDiffer || filesDiffer;
  const missing = [];
  if (page === null) missing.push(t('bld.missing.page'));
  if (serviceId === null) missing.push(t('bld.missing.service'));
  if (cliVersion === null) missing.push(t('bld.missing.cli'));
  if (serviceVersion === null) missing.push(t('bld.missing.serviceVersion'));
  if (filesId === null) missing.push(t('bld.missing.files'));

  const guidance = [];
  if (staleService) {
    guidance.push(versionsDiffer
      ? t('bld.versionsDiffer', { cli: cliVersion, service: serviceVersion })
      : t('bld.filesDiffer', { version: serviceVersion ? ` (${serviceVersion})` : '' }));
    guidance.push(t('bld.restart'));
  }
  if (stalePage) {
    guidance.push(t('bld.stalePage'));
    guidance.push(t('bld.reloadDrops'));
  }
  if (missing.length) {
    guidance.push(t('bld.notKnown', { list: missing.join(', ') }));
  }

  let state = 'current';
  let tone = 'success';
  let headline = t('bld.current');
  if (staleService) {
    state = 'stale-service';
    tone = 'warning';
    headline = t('bld.staleService');
  } else if (stalePage) {
    state = 'stale-page';
    tone = 'warning';
    headline = t('bld.stalePageHeadline');
  } else if (missing.length) {
    state = 'unknown';
    tone = 'info';
    headline = t('bld.unknown');
  }
  return { state, tone, headline, rows: rowsOf(page, data), guidance, reload: stalePage };
}

function rowsOf(page, data) {
  const service = asObject(data.service);
  const cli = asObject(data.cli);
  const files = asObject(data.installed_files);
  const release = asObject(data.release);
  const started = typeof service.started_at === 'string' ? service.started_at : null;
  const serviceVersion = version(service.version);
  const latest = version(release.latest);
  return [
    pageRow(page),
    { label: t('bld.serving'), value: [t('bld.build', { id: short(id(service.build_id)) }), serviceVersion ? t('bld.version', { version: serviceVersion }) : t('bld.versionUnknown'), started ? t('bld.started', { at: started }) : null].filter(Boolean).join(' · ') },
    { label: t('bld.files'), value: t('bld.build', { id: short(id(files.build_id)) }) },
    { label: t('bld.cli'), value: t('bld.version', { version: short(version(cli.version)) }) },
    { label: t('bld.latest'), value: latest
      ? `${latest} (${typeof release.source === 'string' ? release.source : t('bld.cached')}${typeof release.checked_at === 'string' ? t('bld.checked', { at: release.checked_at }) : ''})`
      : t('bld.latestUnknown') },
  ];
}

/** The read of /api/v1/build as `diagnose` takes it, from a `readJson` result. */
export function readOf(result, previous = null) {
  if (!result.failure) return { state: 'ok', data: asObject(result.body).data ?? {}, fetchedAt: asObject(result.body).fetched_at ?? null };
  if (result.status === 401) return { state: 'login' };
  if (result.status === 404) return { state: 'old-server' };
  return { state: 'offline', data: previous?.data ?? null };
}
