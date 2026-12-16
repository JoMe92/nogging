// Which Console is running (workspace-delivery-trust Decision 3). At start the static asset set is
// reduced to a short digest, and that digest is stamped into the one page the browser loads, so a
// tab can later compare what it loaded with what the service serves now. The answer of
// /api/v1/build adds the service's version at start, the installed CLI's version now and the
// digest of the files on disk now, so a stale tab, a stale service and an unknown fact are told
// apart. Nothing here makes a request outside this host, reads Git, starts a process of its own
// beyond the one `nogg api version` the CLI client already runs, or puts a path into the answer.
import { createHash } from 'node:crypto';
import { scopePage, stampWorker } from './offline-shell.js';

/** The meta element of the loaded page that names its build. */
export const BUILD_META = 'nogging-console-build';
const ID = /^[0-9a-f]{12}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/;

/**
 * A short digest of an asset set: every URL and every file's SHA-256, in URL order. Two builds
 * with the same version string but different files give different digests.
 * @param {Map<string, {body: Buffer}>} assets
 * @returns {string} twelve hex characters
 */
export function assetDigest(assets) {
  const hash = createHash('sha256');
  for (const url of [...assets.keys()].sort()) {
    const body = assets.get(url).body;
    hash.update(`${url}\0${createHash('sha256').update(body).digest('hex')}\n`);
  }
  return hash.digest('hex').slice(0, 12);
}

/**
 * Stamp the page with the digest of the set it belongs to. The digest is taken before the stamp,
 * so it names the files as shipped.
 * @param {Map<string, {body: Buffer, type: string}>} assets changed in place
 * @returns {{id: string, files: number}}
 */
export function stampBuild(assets) {
  const id = assetDigest(assets);
  const page = assets.get('/index.html');
  const html = page.body.toString('utf8');
  const meta = `<meta name="${BUILD_META}" content="${id}">`;
  const stamped = html.includes('<meta charset="utf-8">') ? html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  ${meta}`)
    : html.replace('<head>', `<head>\n  ${meta}`);
  assets.set('/index.html', { ...page, body: Buffer.from(scopePage(stamped, id, assets), 'utf8') });
  // TASK-CERCHAT-002: the static route serves /b/<id>/ only for this build.
  Object.defineProperty(assets, 'buildId', { value: id, configurable: true, enumerable: false });
  stampWorker(assets, id);
  return { id, files: assets.size };
}

const safeVersion = (value) => (typeof value === 'string' && VERSION.test(value) && value !== 'unknown' ? value : null);

/**
 * The diagnosis the route answers, read at most once every `ttlMs` however many browsers ask.
 * @param {object} options
 * @param {{id: string, files: number}} options.identity from stampBuild, taken at start
 * @param {string | null} options.startedVersion the `nogg api version` answer at start
 * @param {() => Promise<unknown>} options.readVersion `nogg api version` now
 * @param {() => Map<string, {body: Buffer}>} [options.readAssets] the files on disk now
 * @param {() => number} [options.now]
 * @param {number} [options.ttlMs]
 */
export function createBuildDiagnosis({ identity, startedVersion, readVersion, readAssets, now = Date.now, ttlMs = 15_000 }) {
  const startedAt = new Date(now()).toISOString();
  const started = safeVersion(startedVersion);
  let cached = null;

  async function read() {
    let installed = null;
    let installedState = 'unavailable';
    try {
      const data = /** @type {any} */ (await readVersion());
      installed = safeVersion(data?.nogging_version);
      installedState = installed ? 'known' : 'unknown';
    } catch {
      installedState = 'unavailable';
    }
    let disk = null;
    let diskState = 'unavailable';
    if (readAssets) {
      try {
        disk = assetDigest(readAssets());
        diskState = 'known';
      } catch {
        diskState = 'unavailable';
      }
    }
    return {
      service: { build_id: identity.id, files: identity.files, started_at: startedAt, version: started },
      cli: { version: installed, state: installedState },
      installed_files: { build_id: disk, state: diskState },
      // No release fact is cached on this host, and none is fetched: the latest release is unknown.
      release: { state: 'unknown', latest: null, source: null, checked_at: null },
    };
  }

  return {
    /** @returns {Promise<object>} */
    async current() {
      if (cached && now() - cached.at < ttlMs) return cached.data;
      const data = await read();
      cached = { at: now(), data };
      return data;
    },
  };
}

export const isBuildId = (value) => typeof value === 'string' && ID.test(value);
