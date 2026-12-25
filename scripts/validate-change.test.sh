#!/usr/bin/env bash
# `nogg validate <change>` (TASK-AIV-002, change architecture-improvements-5):
# only what decides whether that live change can be materialized and worked;
# other changes' mapping defects are left out and counted, no host check runs,
# no file is written, and it agrees with `materialize` on mapping defects.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import hashlib, json, os, pathlib, shutil, subprocess, sys, tempfile
from importlib.machinery import SourceFileLoader
source = pathlib.Path(sys.argv[1])
m = SourceFileLoader('validate_change', str(source/'scripts/nogg')).load_module()

# --- small: selecting findings -------------------------------------------------
D = m.MappingDiagnostic
wide = D('ambiguous-bead-identity', 'ambiguous Bead identity: SPEC-x', ('SPEC-x',), repository_wide=True)
mine = D('missing-task', 'SPEC-a maps missing task TASK-A-9', ('SPEC-a',), ('alpha',), ('TASK-A-9',))
other = D('missing-task', 'SPEC-b maps missing task TASK-B-9', ('SPEC-b',), ('beta',), ('TASK-B-9',))
blocking, left_out = m.scoped_mapping_selection([wide, mine, other], target='alpha')
assert blocking == [wide, mine] and left_out == [other], (blocking, left_out)

# --- the planning prompts name the change (the wording is the contract) -------
for prompt in ('.claude/commands/plan.md', '.codex/prompts/plan.md', '.pi/prompts/plan.md',
               'templates/antigravity/skills/nogging-plan/SKILL.md', '.nogging/launch-prompts/planning.md'):
    text = (source/prompt).read_text()
    assert './scripts/nogg validate <change>`' in text, prompt
for prompt in ('.claude/commands/plan.md', '.codex/prompts/plan.md', 'templates/antigravity/skills/nogging-plan/SKILL.md'):
    # The archive step keeps the bare validate: it checks the merged specs of the repository.
    assert 'run `scripts/nogg validate` and resolve' in (source/prompt).read_text(), prompt

# --- medium: a temporary repository with two changes and a stub bd -------------
def bead(bid, change, task=None, status='open'):
    labels = ['openspec:change:'+change] if change else []
    if task: labels.append('openspec:task:'+task)
    return dict(id=bid, labels=labels, status=status)

with tempfile.TemporaryDirectory(prefix='nogg validate change ') as td:
    repo = pathlib.Path(td)/'repo'; repo.mkdir()
    config = repo/'.nogging/config.json'; config.parent.mkdir()
    subprocess.run(['bash', str(source/'scripts/lib/test-fixture-config.sh'), str(source/'.nogging/config.json'), str(config)], check=True)
    subprocess.run(['git', 'init', '-q', str(repo)], check=True)
    (repo/'.gitignore').write_text('.nogging/state/\n')
    alpha = repo/'openspec/changes/alpha/tasks.md'; beta = repo/'openspec/changes/beta/tasks.md'
    for path, text in [(alpha, '- [ ] TASK-A-001 Alpha\n  Tests: small (a case).\n'),
                       (beta, '- [ ] TASK-B-001 Beta\n  Tests: small (a case).\n')]:
        path.parent.mkdir(parents=True); path.write_text(text)
    archived = repo/'openspec/changes/archive/2026-01-01-gamma/tasks.md'
    archived.parent.mkdir(parents=True); archived.write_text('- [x] TASK-G-001 Gamma\n')
    subprocess.run(['git', '-C', str(repo), 'add', '.'], check=True)
    subprocess.run(['git', '-C', str(repo), '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'seed'], check=True)
    tracker = pathlib.Path(td)/'tracker.json'; calls = pathlib.Path(td)/'calls.log'
    tracker.write_text(json.dumps([bead('SPEC-bad', 'beta'), bead('SPEC-g', 'gamma', 'TASK-G-001', 'closed')]))
    # A PATH holding only what the launcher, git and the stub need: no tmux,
    # herdr, systemctl, pi, codex, agy or openspec.
    binaries = pathlib.Path(td)/'bin'; binaries.mkdir()
    for tool in ('sh', 'dirname', 'python3', 'git', 'env'):
        os.symlink(shutil.which(tool), binaries/tool)
    stub = binaries/'bd'
    stub.write_text(f'''#!{sys.executable}
import json, pathlib, sys
with open({str(calls)!r}, 'a') as log: log.write(' '.join(sys.argv[1:]) + '\\n')
p = pathlib.Path({str(tracker)!r}); issues = json.loads(p.read_text())
if sys.argv[1] == 'list': print(json.dumps(issues))
elif sys.argv[1] == 'create':
    labels = sys.argv[sys.argv.index('--labels')+1].split(',')
    issues.append(dict(id='SPEC-new%d' % len(issues), labels=labels, status='open')); p.write_text(json.dumps(issues))
    print('SPEC-new%d' % (len(issues) - 1))
elif sys.argv[1] == 'update': pass
else: sys.exit(2)
'''); stub.chmod(0o755)
    env = {'HOME': td, 'NOGGING_ROOT': str(repo), 'PATH': str(binaries)}
    def nogg(*args, path=None):
        run_env = dict(env, PATH=path) if path else env
        return subprocess.run([str(source/'scripts/nogg'), *args], cwd=repo, env=run_env, text=True, capture_output=True)
    def checksum():
        digest = hashlib.sha256()
        for path in sorted(p for p in repo.rglob('*') if p.is_file() and '.git' not in p.relative_to(repo).parts[:1]):
            digest.update(str(path.relative_to(repo)).encode() + b'\0' + path.read_bytes())
        return digest.hexdigest()

    # An other-change defect passes `validate alpha`, left out and counted once.
    before = checksum(); calls.write_text('')
    r = nogg('validate', 'alpha')
    assert r.returncode == 0, r.stdout + r.stderr
    assert r.stdout.count('left out') == 1 and '1 mapping defect(s) of other changes left out' in r.stdout, r.stdout
    assert 'SPEC-bad' not in r.stdout and 'FAIL' not in r.stdout, r.stdout
    # No host check printed, no file written, no sentinel bootstrapped, one tracker read.
    for host in ('tmux', 'herdr', 'systemctl', 'systemd', 'pi ', 'codex', 'agy', 'orchestrator', 'loop'):
        assert host not in r.stdout.lower(), (host, r.stdout)
    assert checksum() == before, 'validate <change> wrote a file'
    assert not (repo/'.nogging/locks/openspec.readonly').exists(), 'validate <change> bootstrapped the sentinel'
    assert [line.split()[0] for line in calls.read_text().splitlines()] == ['list'], calls.read_text()

    # The same defect: the bare validate fails and names the Bead.
    bare = nogg('validate', path=str(binaries)+os.pathsep+os.environ['PATH'])
    assert bare.returncode != 0 and 'SPEC-bad has incomplete OpenSpec labels' in bare.stdout, bare.stdout

    # A Bead-less task of alpha whose Check: demands the full suite fails and is named.
    alpha.write_text(alpha.read_text() + '- [ ] TASK-A-002 Alpha next\n  Tests: small (a case). Check: ./scripts/test.\n')
    r = nogg('validate', 'alpha')
    assert r.returncode == 1 and 'FAIL' in r.stdout and 'TASK-A-002' in r.stdout, r.stdout
    assert nogg('validate', 'beta').stdout.count('TASK-A-002') == 0
    alpha.write_text('- [ ] TASK-A-001 Alpha\n  Tests: small (a case).\n')

    # A lite change gets its score and refusals; the other change does not.
    (beta.parent/'.openspec.yaml').write_text('schema: spec-driven\nx-nogging-ceremony: lite\n')
    (beta.parent/'proposal.md').write_text('# Beta\n')
    r = nogg('validate', 'beta')
    assert r.returncode == 1 and 'FAIL  lite spec beta' in r.stdout, r.stdout
    assert 'lite spec' not in nogg('validate', 'alpha').stdout
    (beta.parent/'.openspec.yaml').unlink(); (beta.parent/'proposal.md').unlink()

    # An unknown and an archived name exit 2 and name it.
    for name, word in (('nope', 'not a live change'), ('gamma', 'archived'), ('archive', 'not a live change')):
        r = nogg('validate', name)
        assert r.returncode == 2 and name in r.stderr and word in r.stderr, (name, r.stderr)

    # A repository-wide defect fails `validate alpha` and `materialize alpha` refuses it.
    rows = json.loads(tracker.read_text())
    tracker.write_text(json.dumps(rows + [bead('SPEC-twin', 'beta'), bead('SPEC-twin', 'alpha')]))
    r = nogg('validate', 'alpha')
    assert r.returncode == 1 and 'FAIL  ambiguous Bead identity: SPEC-twin' in r.stdout, r.stdout
    assert nogg('materialize', 'alpha').returncode != 0
    # The other-change defect alone passes both.
    tracker.write_text(json.dumps(rows))
    assert nogg('validate', 'alpha').returncode == 0
    r = nogg('materialize', 'alpha')
    assert r.returncode == 0 and 'SPEC-bad' in r.stderr, r.stdout + r.stderr

    # beads-owned-status Decision 7: `Depends on:` is checked from the files alone. An
    # unknown TASK ID, a self edge and a cycle fail and are named, also with Beads
    # unreachable; a Bead ID is checked only when Beads answers.
    gamma_dep = alpha.read_text()
    def deps(*rows):
        alpha.write_text(''.join('- [ ] %s Alpha %s\n  Tests: small (a case).\n%s\n' % (
            task, task, '  Depends on: %s.\n' % dep if dep else '') for task, dep in rows))
    broken = str(binaries/'broken'); os.makedirs(broken, exist_ok=True)
    for tool in ('sh', 'dirname', 'python3', 'git', 'env'):
        if not os.path.exists(os.path.join(broken, tool)): os.symlink(shutil.which(tool), os.path.join(broken, tool))
    with open(os.path.join(broken, 'bd'), 'w') as fh: fh.write('#!/bin/sh\necho "bd: cannot reach the database" >&2\nexit 1\n')
    os.chmod(os.path.join(broken, 'bd'), 0o755)
    deps(('TASK-A-001', None), ('TASK-A-002', 'TASK-A-001, TASK-B-001, TASK-G-001'))
    r = nogg('validate', 'alpha')
    assert r.returncode == 0 and 'depends on' not in r.stdout, r.stdout
    # The parsing cases are plan_records_test.py's; here the command names them, the cycle
    # also with the tracker unreachable, and materialize refuses an unknown id.
    for rows, want, paths in (([('TASK-A-001', 'TASK-NOPE-001')], 'TASK-A-001 names TASK-NOPE-001, which is in no tasks.md', (None,)),
                              ([('TASK-A-001', 'TASK-A-002'), ('TASK-A-002', 'TASK-A-001')],
                               'a cycle TASK-A-001 -> TASK-A-002 -> TASK-A-001', (None, broken))):
        deps(*rows)
        for path in paths:
            r = nogg('validate', 'alpha', path=path)
            assert r.returncode == 1 and 'FAIL  depends on: alpha: ' + want in r.stdout, (path, r.stdout, r.stderr)
    deps(('TASK-A-001', 'TASK-NOPE-001'))
    calls.write_text('')
    r = nogg('materialize', 'alpha')
    assert r.returncode != 0 and 'TASK-NOPE-001' in r.stderr + r.stdout, r.stdout + r.stderr
    assert 'create' not in calls.read_text(), calls.read_text()
    deps(('TASK-A-001', 'SPEC-g'), ('TASK-A-002', 'SPEC-ghost'))
    r = nogg('validate', 'alpha')
    assert r.returncode == 1 and 'FAIL  depends on: alpha: TASK-A-002 names SPEC-ghost, which is no Bead in the tracker' in r.stdout, r.stdout
    assert 'SPEC-g,' not in r.stdout and 'names SPEC-g ' not in r.stdout, r.stdout
    r = nogg('validate', 'alpha', path=broken)
    assert 'names SPEC-ghost' not in r.stdout and 'NOTE  depends on: Bead IDs not checked' in r.stdout, r.stdout
    alpha.write_text(gamma_dep)
print('validate-change: ok')
PY
