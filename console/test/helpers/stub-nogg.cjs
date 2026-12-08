#!/usr/bin/env node
// A stub `scripts/nogg` for the Console's medium tests. It answers `nogg api <verb>` from
// `<root>/stub.json` ({"<verb>": {"status": n, "stdout": "...", "hang": true, "grandchild": true}}),
// and otherwise
// prints the shared example of the published contract when it exists
// (schemas/console-api/v1/examples/<verb>.json in this repository), or a built-in minimal
// document. Every call is appended to `<root>/calls.log`, so a test can count processes.
// It is CommonJS on purpose: the copy is an extensionless `scripts/nogg` with no
// package.json beside it, which every supported Node reads as CommonJS.
'use strict';
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

const root = dirname(dirname(__filename));   // <root>/scripts/nogg -> <root>
const repo = process.env.CONSOLE_TEST_REPO ?? '';
const [command, verb = '', ...rest] = process.argv.slice(2);
appendFileSync(join(root, 'calls.log'), `${[command, verb, ...rest].join(' ')}\n`);
if (command !== 'api') {
  process.stderr.write('stub nogg: only `api` is stubbed\n');
  process.exit(2);
}
const config = existsSync(join(root, 'stub.json')) ? JSON.parse(readFileSync(join(root, 'stub.json'), 'utf8')) : {};
const scripted = config[verb];
if (scripted?.grandchild) {
  // Something nogg started that keeps its standard output open after nogg itself ends.
  require('node:child_process').spawn('sleep', ['5'], { stdio: ['ignore', 'inherit', 'inherit'] }).unref();
}
if (scripted?.hang) {
  setInterval(() => {}, 1000);
} else if (scripted) {
  process.stdout.write(scripted.stdout ?? '');
  process.exitCode = scripted.status ?? 0;
} else {
  const example = repo && join(repo, 'schemas', 'console-api', 'v1', 'examples', `${verb}.json`);
  if (example && existsSync(example)) {
    process.stdout.write(readFileSync(example, 'utf8'));
  } else if (verb === 'version') {
    process.stdout.write(JSON.stringify({
      api_version: 1,
      generated_at: '2026-12-08T12:00:00Z',
      data: { supported: [1], console_state_dir: join(root, '.nogging', 'state', 'console') },
    }));
  } else {
    process.stdout.write(JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z',
      error: { code: 'not_implemented', message: `stub nogg has no ${verb}` } }));
    process.exitCode = 1;
  }
}
