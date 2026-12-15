#!/usr/bin/env bash
# Archive readiness classifies each Bead once per call, with the same answers as the
# per-change walk; the commit check walks history only for changes missing from HEAD.
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
import copy, itertools, os, pathlib, random, subprocess, sys, tempfile
from importlib.machinery import SourceFileLoader
from unittest.mock import patch
m = SourceFileLoader('completion_index', str(pathlib.Path(sys.argv[1]) / 'scripts/nogg')).load_module()

def reference(change, tasks, issues, scope_tasks=None):
    """The issue-order walk before the index: the first failure decides the reason."""
    approved = {t for t, i in tasks.items() if i['change'] == change
                and (scope_tasks is not None or not i.get('archived'))
                and (scope_tasks is None or t in scope_tasks)}
    if not approved:
        return 'no approved live tasks'
    seen, mapped = set(), set()
    for issue in issues:
        bid = str(m.issue_id(issue) or '')
        if not bid or bid in seen:
            return 'ambiguous Bead identity'
        seen.add(bid)
        c = m.classify_mapping(issue)
        if c.kind == 'invalid' and any(d.repository_wide or change in d.changes or approved.intersection(d.task_ids)
                                       for d in c.diagnostics):
            return 'invalid mapping affects change'
        if c.kind != 'mapped':
            continue
        if c.task in approved and c.change != change:
            return 'task owner mismatch'
        if c.change == change:
            if scope_tasks is not None and c.task not in approved:
                continue
            if c.task not in approved or c.task in mapped:
                return 'missing or duplicate approved mapping'
            mapped.add(c.task)
    return None if mapped == approved else 'approved task not materialized'

changes = ['alpha', 'beta', 'gamma', 'delta']
tasks = {f'TASK-{c.upper()}-{n:03d}': dict(change=c, file=None) for c in changes for n in (1, 2)}
tasks['TASK-DELTA-002']['archived'] = True
def mapped(bid, change, task, status='closed', deps=()):
    return dict(id=bid, status=status, labels=[f'openspec:change:{change}', f'openspec:task:{task}'],
                dependencies=list(deps))
fixture = [mapped('SPEC-a1', 'alpha', 'TASK-ALPHA-001'), mapped('SPEC-a2', 'alpha', 'TASK-ALPHA-002'),
           mapped('SPEC-b1', 'beta', 'TASK-BETA-001'), mapped('SPEC-b2', 'beta', 'TASK-BETA-002', 'open'),
           mapped('SPEC-g1', 'gamma', 'TASK-GAMMA-001'),
           mapped('SPEC-g2', 'gamma', 'TASK-GAMMA-002', deps=[dict(type='blocks', depends_on_id='SPEC-f')]),
           dict(id='SPEC-f', status='open', labels=['openspec:change:gamma', 'openspec:followup']),
           dict(id='SPEC-af', status='blocked', labels=['openspec:change:alpha', 'openspec:followup']),
           mapped('SPEC-d1', 'delta', 'TASK-DELTA-001'),
           dict(id='SPEC-x', status='open', labels=['openspec:change:delta', 'openspec:change:beta',
                                                    'openspec:task:TASK-DELTA-001'])]
calls = []
real = m.classify_mapping
def counting(issue):
    calls.append(issue['id']); return real(issue)
with patch.object(m, 'classify_mapping', counting):
    ready = m.archive_ready_changes(tasks, fixture)
assert ready == ['alpha'], ready
assert sorted(calls) == sorted(i['id'] for i in fixture), f'each Bead not classified once: {calls}'

# Same reasons as the walk, unscoped and scoped, over perturbed trackers.
rng = random.Random(8)
extras = [mapped('SPEC-dup', 'alpha', 'TASK-ALPHA-001'), mapped('SPEC-own', 'beta', 'TASK-ALPHA-002'),
          dict(id='SPEC-bad', status='closed', labels=['openspec:change:beta']),
          mapped('SPEC-stray', 'alpha', 'TASK-ALPHA-404'), dict(id='', status='open', labels=[]),
          copy.deepcopy(fixture[0])]
for _ in range(400):
    rows = copy.deepcopy(fixture) + rng.sample(extras, rng.randint(0, 3))
    rng.shuffle(rows)
    for change, scope in itertools.product(changes, (None, {'TASK-ALPHA-001'}, {'TASK-DELTA-002'})):
        got = m.change_completion(change, tasks, rows, scope_tasks=scope)
        want = reference(change, tasks, rows, scope)
        if want is None:
            assert got.reason in ('', 'mapped work or blocking dependencies unresolved'), (change, scope, got)
        else:
            assert got.reason == want and not got.complete, (change, scope, got, want)
    index = m.completion_index(rows)
    assert [c for c in changes if m.change_completion(c, tasks, rows, index=index).complete] == \
           [c for c in changes if m.change_completion(c, tasks, rows).complete]

# Commit check: every live change in HEAD walks no history; the rest still do.
with tempfile.TemporaryDirectory() as tmp:
    git = lambda *a: subprocess.run(['git', '-C', tmp, *a], check=True, capture_output=True, text=True)
    git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't')
    for name in ('kept', 'gone'):
        p = pathlib.Path(tmp, 'openspec/changes', name); p.mkdir(parents=True)
        (p / 'tasks.md').write_text('- [ ] TASK\n')
    git('add', '-A'); git('commit', '-qm', 'one')
    git('rm', '-rq', 'openspec/changes/gone'); git('commit', '-qm', 'two')
    pathlib.Path(tmp, 'openspec/changes/fresh').mkdir()
    pathlib.Path(tmp, 'openspec/changes/fresh/tasks.md').write_text('x\n')
    walks = []
    real_popen = m.subprocess.Popen
    def popen(args, **kw):
        if 'log' in args: walks.append(args)
        return real_popen(args, **kw)
    with patch.object(m, 'ROOT', pathlib.Path(tmp)), patch.object(m.subprocess, 'Popen', popen), \
         patch.dict(os.environ, {'GIT_DIR': str(pathlib.Path(tmp, '.git')), 'GIT_WORK_TREE': tmp}):
        dirty, logged = m.materialized_change_state(['kept'])
        assert logged == {'kept'} and not walks, (logged, walks)
        dirty, logged = m.materialized_change_state(['kept', 'gone', 'fresh'])
        assert logged == {'kept', 'gone'}, logged
        assert 'openspec/changes/fresh/tasks.md' in dirty, dirty
        assert len(walks) == 1 and 'openspec/changes/kept' not in walks[0], walks

# This repository's CI job that runs scripts/test is `checks`; its configuration matches it,
# and the shipped default stays `test`.
import json, re
sys.path.insert(0, str(pathlib.Path(sys.argv[1]) / 'scripts/lib'))
import testing_stages
settings, problems = testing_stages.parse_testing(
    json.loads((pathlib.Path(sys.argv[1]) / '.nogging/config.json').read_text())['testing'])[:2]
pattern = settings['ci']['job_pattern']
assert not problems and re.search(pattern, 'checks', re.I) and not re.search(pattern, 'lint', re.I), pattern
assert testing_stages.DEFAULTS['ci']['job_pattern'] == 'test'
print('ok')
PY
