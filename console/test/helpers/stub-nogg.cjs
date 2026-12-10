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
const { appendFileSync, existsSync, readFileSync, statSync } = require('node:fs');
const { dirname, join } = require('node:path');

const root = dirname(dirname(__filename));   // <root>/scripts/nogg -> <root>
const repo = process.env.CONSOLE_TEST_REPO ?? '';
const [command, verb = '', ...rest] = process.argv.slice(2);
appendFileSync(join(root, 'calls.log'), `${[command, verb, ...rest].join(' ')}\n`);
const config = existsSync(join(root, 'stub.json')) ? JSON.parse(readFileSync(join(root, 'stub.json'), 'utf8')) : {};
if (command === 'ticket') {
  // `nogg ticket <verb> ... --grant <id>`: record the grant the Console wrote (from
  // CONSOLE_TEST_STATE_DIR) in <root>/grants.log, then answer from stub.json's "ticket <verb>"
  // entry, or with the gate's `not_built` while the verbs are unbuilt.
  const at = rest.indexOf('--grant');
  const id = at >= 0 ? rest[at + 1] : '';
  const dir = process.env.CONSOLE_TEST_STATE_DIR ?? '';
  const grant = dir && /^[0-9a-f]{32}$/.test(id) ? join(dir, 'grants', `${id}.json`) : '';
  appendFileSync(join(root, 'grants.log'), `${grant && existsSync(grant) ? readFileSync(grant, 'utf8') : 'none'}\n`);
  const answer = config[`ticket ${verb}`];
  if (answer?.hang) {
    setInterval(() => {}, 1000);
  } else {
    process.stdout.write(answer?.stdout ?? JSON.stringify({ api_version: 1, generated_at: '2026-12-08T12:00:00Z',
      error: { code: 'not_built', message: `nogg ticket ${verb} passed the gate but is not built yet` } }));
    process.exitCode = answer ? (answer.status ?? 0) : 1;
  }
} else if (command !== 'api') {
  process.stderr.write('stub nogg: only `api` and `ticket` are stubbed\n');
  process.exit(2);
} else {

const scripted = config[verb];
if (scripted?.grandchild) {
  // Something nogg started that keeps its standard output open after nogg itself ends.
  require('node:child_process').spawn('sleep', ['5'], { stdio: ['ignore', 'inherit', 'inherit'] }).unref();
}
if (scripted?.follow) {
  // A long-lived `watch`: print the scripted start lines ({run} is this start's number), then
  // pass on every line a test appends to <root>/watch.feed; `#exit <n>` ends the process with
  // that status, and so does a closed standard input (status 0).
  const run = readFileSync(join(root, 'calls.log'), 'utf8').split('\n').filter((l) => l === 'api watch').length;
  const feed = join(root, 'watch.feed');
  let offset = existsSync(feed) ? statSync(feed).size : 0; // before the start lines: a test appends only after reading them
  for (const line of scripted.start ?? []) process.stdout.write(`${line.replace(/\{run\}/g, String(run))}\n`);
  process.stdin.on('data', () => {});
  process.stdin.on('end', () => process.exit(0));
  setInterval(() => {
    if (!existsSync(feed) || statSync(feed).size <= offset) return;
    const text = readFileSync(feed, 'utf8').slice(offset);
    const complete = text.slice(0, text.lastIndexOf('\n') + 1);
    offset += complete.length;
    for (const line of complete.split('\n').filter(Boolean)) {
      const stop = /^#exit (\d+)$/.exec(line);
      if (stop) process.exit(Number(stop[1]));
      process.stdout.write(`${line}\n`);
    }
  }, 15);
} else if (scripted?.hang) {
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
}
