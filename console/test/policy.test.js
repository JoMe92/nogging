// Small tests of the request and response policy (design Decision 4), pure functions only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CSP, LIMITS, LOGIN_PATH, checkHostAndOrigin, checkMethod, expectedHost, isJson, requestPath,
  responseHeaders, tooManyHeaders,
} from '../server/policy.js';

const HOST = expectedHost('127.0.0.1', 7480);

test('the expected Host is the literal address and port, IPv6 bracketed', () => {
  assert.equal(HOST, '127.0.0.1:7480');
  assert.equal(expectedHost('::1', 7480), '[::1]:7480');
  assert.equal(expectedHost('fd00::5', 80), '[fd00::5]:80');
});

test('link-local zone is excluded from expected Host and Origin', () => {
  const host = expectedHost('fe80::1%eth0', 7480);
  assert.equal(host, '[fe80::1]:7480');
  assert.equal(checkHostAndOrigin({ host, origin: 'http://[fe80::1]:7480' }, host).ok, true);
  assert.equal(checkHostAndOrigin({ host: '[fe80::1%eth0]:7480' }, host).status, 421);
  assert.equal(checkHostAndOrigin({ host, origin: 'http://[fe80::1%eth0]:7480' }, host).status, 403);
});

test('Host rules: only the bound address and port, exactly', () => {
  assert.deepEqual(checkHostAndOrigin({ host: HOST }, HOST), { ok: true });
  for (const host of ['evil.example:7480', 'localhost:7480', '127.0.0.1', '127.0.0.1:7481', '127.0.0.1:7480.', ' 127.0.0.1:7480']) {
    const verdict = checkHostAndOrigin({ host }, HOST);
    assert.equal(verdict.ok, false, host);
    assert.equal(verdict.status, 421, host);
  }
  assert.equal(checkHostAndOrigin({}, HOST).status, 400);
  assert.equal(checkHostAndOrigin({ host: '' }, HOST).status, 400);
});

test('Origin rules: absent or this Console only', () => {
  assert.equal(checkHostAndOrigin({ host: HOST, origin: `http://${HOST}` }, HOST).ok, true);
  for (const origin of ['https://evil.example', 'null', `https://${HOST}`, 'http://localhost:7480', '']) {
    const verdict = checkHostAndOrigin({ host: HOST, origin }, HOST);
    assert.equal(verdict.status, 403, origin);
  }
});

test('a configured Serve host accepts only its HTTPS origin', () => {
  const host = 'console.tailnet.ts.net:8443';
  assert.deepEqual(checkHostAndOrigin({ host, origin: `https://${host}` }, host, 'https:'), { ok: true });
  assert.equal(checkHostAndOrigin({ host: 'console.tailnet.ts.net', origin: `https://${host}` }, host, 'https:').status, 421);
  assert.equal(checkHostAndOrigin({ host: 'console.tailnet.ts.net:443', origin: `https://${host}` }, host, 'https:').status, 421);
  assert.equal(checkHostAndOrigin({ host, origin: `http://${host}` }, host, 'https:').status, 403);
  assert.equal(checkHostAndOrigin({ host: `evil.${host}`, origin: `https://${host}` }, host, 'https:').status, 421);
});

test('method rules: GET and HEAD everywhere, POST on login only', () => {
  assert.equal(checkMethod('GET', '/api/v1/sessions', {}).ok, true);
  assert.equal(checkMethod('HEAD', '/', {}).ok, true);
  for (const method of ['DELETE', 'PUT', 'PATCH', 'OPTIONS', 'TRACE', 'CONNECT', 'POST']) {
    const verdict = checkMethod(method, '/api/v1/sessions', { origin: `http://${HOST}`, 'content-type': 'application/json' });
    assert.equal(verdict.status, 405, method);
    assert.equal(verdict.allow, 'GET, HEAD');
  }
  assert.equal(checkMethod('PUT', LOGIN_PATH, {}).allow, 'POST');
});

test('a login POST needs an Origin and a JSON body', () => {
  const origin = `http://${HOST}`;
  assert.equal(checkMethod('POST', LOGIN_PATH, { 'content-type': 'application/json' }).status, 403);
  assert.equal(checkMethod('POST', LOGIN_PATH, { origin }).status, 415);
  assert.equal(checkMethod('POST', LOGIN_PATH, { origin, 'content-type': 'text/plain' }).status, 415);
  assert.equal(checkMethod('POST', LOGIN_PATH, { origin, 'content-type': 'application/x-www-form-urlencoded' }).status, 415);
  assert.equal(checkMethod('POST', LOGIN_PATH, { origin, 'content-type': 'application/json' }).ok, true);
  assert.equal(checkMethod('POST', LOGIN_PATH, { origin, 'content-type': 'Application/JSON; charset=utf-8' }).ok, true);
  assert.equal(isJson(undefined), false);
});

test('request paths: plain absolute paths of bounded size only', () => {
  assert.equal(requestPath('/'), '/');
  assert.equal(requestPath('/api/v1/sessions?x=1'), '/api/v1/sessions');
  assert.equal(requestPath('/css/base.css#frag'), '/css/base.css');
  for (const url of ['', 'http://evil.example/', '//evil.example/x', '/../etc/passwd', '/css/%2e%2e/x',
    '/a\\b', '/a%5cb', '/a%00b', '/bad%zz', `/${'a'.repeat(LIMITS.maxUrlBytes)}`, '*']) {
    assert.equal(requestPath(url), null, url);
  }
});

test('header count is bounded', () => {
  const lines = (n) => Array.from({ length: n * 2 }, (_, i) => `h${i}`);
  assert.equal(tooManyHeaders(lines(LIMITS.maxHeaderCount)), false);
  assert.equal(tooManyHeaders(lines(LIMITS.maxHeaderCount + 1)), true);
});

test('the limits bound size, headers, connections and time', () => {
  assert.ok(LIMITS.maxBodyBytes > 0 && LIMITS.maxBodyBytes <= 64 * 1024);
  assert.ok(LIMITS.maxConnections > 0 && LIMITS.maxConnections <= 64);
  assert.ok(LIMITS.requestTimeoutMs > 0 && LIMITS.headersTimeoutMs > 0 && LIMITS.headersTimeoutMs <= LIMITS.requestTimeoutMs);
});

test('the CSP allows only this origin and requires Trusted Types', () => {
  const directives = new Map(CSP.split('; ').map((part) => {
    const [name, ...values] = part.split(' ');
    return [name, values.join(' ')];
  }));
  assert.equal(directives.get('default-src'), "'none'");
  for (const name of ['script-src', 'style-src', 'font-src', 'connect-src']) {
    assert.equal(directives.get(name), "'self'", name);
  }
  // SPEC-xzop0: attached-image thumbnails are blob: URLs; img-src allows exactly self and blob:.
  assert.equal(directives.get('img-src'), "'self' blob:");
  assert.equal(directives.get('base-uri'), "'none'");
  assert.equal(directives.get('form-action'), "'none'");
  assert.equal(directives.get('frame-ancestors'), "'none'");
  assert.equal(directives.get('require-trusted-types-for'), "'script'");
  assert.doesNotMatch(CSP, /unsafe|https?:|\*/);
});

test('every answer carries the policy; API answers are never cached', () => {
  for (const path of ['/', '/index.html', '/api/v1/sessions', '/api']) {
    const headers = responseHeaders(path);
    assert.equal(headers['Content-Security-Policy'], CSP);
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['Referrer-Policy'], 'no-referrer');
  }
  assert.equal(responseHeaders('/api/v1/sessions')['Cache-Control'], 'no-store');
  assert.equal(responseHeaders('/')['Cache-Control'], undefined);
  assert.equal(responseHeaders('/apix')['Cache-Control'], undefined);
});

test('the installable Console adds exactly manifest-src and worker-src, both self', () => {
  const directives = CSP.split('; ').map((part) => part.split(' ')[0]);
  assert.deepEqual(directives, ['default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src',
    'manifest-src', 'worker-src', 'base-uri', 'form-action', 'frame-ancestors', 'require-trusted-types-for']);
  assert.match(CSP, /(^|; )manifest-src 'self'(;|$)/);
  assert.match(CSP, /(^|; )worker-src 'self'(;|$)/);
});

test('an image answer replaces the page policy with the sandbox policy and is never stored (TASK-CAI-002)', async () => {
  const { IMAGE_HEADERS } = await import('../server/routes/chat-image-read.js');
  const headers = responseHeaders(`/api/v1/planner/chat-images/${'a'.repeat(32)}`, IMAGE_HEADERS);
  assert.equal(headers['Content-Security-Policy'], "default-src 'none'; sandbox");
  assert.equal(headers['Cache-Control'], 'private, no-store');
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Cross-Origin-Resource-Policy'], 'same-origin');
  assert.equal(headers['Referrer-Policy'], 'no-referrer');
});
