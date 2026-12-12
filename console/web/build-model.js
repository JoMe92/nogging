// Which Console am I looking at (workspace-delivery-trust Decision 3), as a pure model: the page's
// own build digest, the answer of /api/v1/build and the verdict they make. No DOM and no fetch.
// A page, a service, the installed files and the CLI can each be a different build; "unknown" is
// its own state and is never read as "current", and an unknown latest release is never read as
// "up to date". The view (views/settings-build.js) puts every string in as text.

export const BUILD_META = 'nogging-console-build';
const ID = /^[0-9a-f]{12}$/;

const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const id = (value) => (typeof value === 'string' && ID.test(value) ? value : null);
const version = (value) => (typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/.test(value) ? value : null);

/** The digest the loaded document carries, or null (an older service stamped no page). */
export function pageBuildId(doc) {
  return id(doc?.querySelector?.(`meta[name="${BUILD_META}"]`)?.getAttribute('content'));
}

const short = (value) => (value ? value : 'unknown');

/**
 * What the diagnostics row shows.
 * @param {{pageId: string | null, read: {state: 'ok' | 'login' | 'old-server' | 'offline', data?: object, fetchedAt?: string | null, stale?: boolean}}} input
 * @returns {{state: string, tone: 'success' | 'info' | 'warning' | 'danger', headline: string, rows: {label: string, value: string}[],
 *            guidance: string[], reload: boolean}}
 */
export function diagnose({ pageId, read }) {
  const page = id(pageId);
  const rows = [{ label: 'This page', value: page ? `build ${page}` : 'unknown: the service that sent it did not name its build' }];
  if (read.state === 'login') {
    return { state: 'login', tone: 'warning', headline: 'Sign in again to compare this page with the service.', rows, reload: false,
      guidance: ['Get a new link with `nogg console login` at your terminal on the host.'] };
  }
  if (read.state === 'old-server') {
    return { state: 'old-server', tone: 'warning', reload: false,
      headline: 'The service predates build diagnostics, so this page cannot be compared with it.',
      rows,
      guidance: ['The service is older than the installed files. Restart it at your terminal on the host (docs/console.md, Service); the Console never restarts itself.'] };
  }
  if (read.state !== 'ok') {
    return { state: 'offline', tone: 'warning', reload: false,
      headline: read.data ? 'The service did not answer; showing the last answer.' : 'The service did not answer, so the build is unknown.',
      rows: read.data ? rowsOf(page, asObject(read.data)) : rows,
      guidance: ['Nothing was changed. The page tries again on its own; check `nogg console service status` at the host if it does not.'] };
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
  if (page === null) missing.push('the build of this page');
  if (serviceId === null) missing.push('the build the service runs');
  if (cliVersion === null) missing.push('the installed CLI version');
  if (serviceVersion === null) missing.push('the version the service started with');
  if (filesId === null) missing.push('the installed Console files');

  const guidance = [];
  if (staleService) {
    guidance.push(versionsDiffer
      ? `The installed CLI is ${cliVersion}, but the service started on ${serviceVersion} and still serves it.`
      : `The service and the installed files report the same version${serviceVersion ? ` (${serviceVersion})` : ''}, but their files differ.`);
    guidance.push('Restart the Console service at your terminal on the host to run the installed build (docs/console.md, Service). The Console never restarts itself.');
  }
  if (stalePage) {
    guidance.push('This tab was loaded from an earlier build than the one the service serves now. Reload to get the current page.');
    guidance.push('Reloading drops what you typed in an open form and nothing is saved for you; finish or copy a draft first.');
  }
  if (missing.length) {
    guidance.push(`Not known: ${missing.join(', ')}. To inspect, run \`nogg api version\` and \`nogg console service status\` at the host.`);
  }

  let state = 'current';
  let tone = 'success';
  let headline = 'This page, the service and the installed files are one build.';
  if (staleService) {
    state = 'stale-service';
    tone = 'warning';
    headline = 'The service runs an earlier build than the one installed.';
  } else if (stalePage) {
    state = 'stale-page';
    tone = 'warning';
    headline = 'This tab shows an earlier build than the service serves.';
  } else if (missing.length) {
    state = 'unknown';
    tone = 'info';
    headline = 'The build cannot be fully checked: some of it is unknown.';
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
    { label: 'This page', value: page ? `build ${page}` : 'unknown: the service that sent it did not name its build' },
    { label: 'Serving build', value: [`build ${short(id(service.build_id))}`, serviceVersion ? `version ${serviceVersion}` : 'version unknown', started ? `started ${started}` : null].filter(Boolean).join(' · ') },
    { label: 'Installed files', value: `build ${short(id(files.build_id))}` },
    { label: 'Installed CLI', value: `version ${short(version(cli.version))}` },
    { label: 'Latest release', value: latest
      ? `${latest} (${typeof release.source === 'string' ? release.source : 'cached'}${typeof release.checked_at === 'string' ? `, checked ${release.checked_at}` : ''})`
      : 'unknown: no release is looked up from here, so this says nothing about being up to date' },
  ];
}

/** The read of /api/v1/build as `diagnose` takes it, from a `readJson` result. */
export function readOf(result, previous = null) {
  if (!result.failure) return { state: 'ok', data: asObject(result.body).data ?? {}, fetchedAt: asObject(result.body).fetched_at ?? null };
  if (result.status === 401) return { state: 'login' };
  if (result.status === 404) return { state: 'old-server' };
  return { state: 'offline', data: previous?.data ?? null };
}
