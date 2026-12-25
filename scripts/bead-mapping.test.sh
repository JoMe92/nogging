#!/usr/bin/env bash
set -euo pipefail
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
from importlib.machinery import SourceFileLoader
from unittest.mock import patch
from pathlib import Path
import sys
m = SourceFileLoader('bead_mapping', str(Path(sys.argv[1])/'scripts/nogg')).load_module()
change, other = 'openspec:change:alpha', 'openspec:change:beta'
task, task2, followup = 'openspec:task:TASK-A-001', 'openspec:task:TASK-A-002', 'openspec:followup'
def classify(labels):
    return m.classify_mapping({'id':'SPEC-proof', 'labels':labels})
for labels, kind, ch, tk in [([], 'unmapped', None, None), (['discovery'], 'unmapped', None, None),
                            ([change,task], 'mapped','alpha','TASK-A-001'),
                            ([followup,change], 'followup','alpha',None)]:
    got = classify(labels)
    assert (got.kind,got.change,got.task,got.diagnostics)==(kind,ch,tk,())
for labels, code, scope in [([change], 'incomplete-label-pair', ('alpha',)),
                            ([task], 'incomplete-label-pair', ()),
                            ([change,other,task], 'duplicate-change-labels', ('alpha','beta')),
                            ([change,task,task2], 'duplicate-task-labels', ('alpha',)),
                            ([change,change,task], 'duplicate-change-labels', ('alpha',)),
                            ([change,task,task], 'duplicate-task-labels', ('alpha',)),
                            ([change,followup,task], 'followup-with-task', ('alpha',)),
                            ([followup], 'followup-without-change', ()),
                            ([change,followup,followup], 'duplicate-followup-labels', ('alpha',)),
                            (['openspec:change:',task], 'empty-mapping-label', ())]:
    before = list(labels)
    got = classify(labels)
    assert got.kind == 'invalid'
    diagnostic = next(d for d in got.diagnostics if d.code==code)
    assert diagnostic.changes==scope and diagnostic.repository_wide==(not bool(scope))
    assert diagnostic.bead_ids==('SPEC-proof',)
    assert m.mapping({'id':'SPEC-proof','labels':labels})==(None,None)
    assert labels==before, 'classifier changed input'
for labels in [{}, '', False, {'malformed':'labels'}, [True], ['discovery',None]]:
    got=classify(labels)
    assert got.kind=='invalid' and got.diagnostics[0].repository_wide
# Validation accepts a real non-task follow-up and still rejects every malformed
# association, preserving strict audit behavior without inventing a task.
issues=[{'id':'SPEC-follow','labels':[change,followup]}, {'id':'SPEC-bad','labels':[change]}]
with patch.object(m,'task_map',return_value=({},[])), patch.object(m,'beads',return_value=issues), patch.object(m,'limbo_warnings',return_value=[]):
    tasks,returned,problems,warnings=m.validate()
    assert returned==issues and problems==['SPEC-bad has incomplete OpenSpec labels']
# TASK-CER-002 (adaptive-ceremony): a fast-lane Bead carries `ceremony:fast` and
# no `openspec:` label. The mapping layer already treats it as a valid unmapped
# Bead; these checks show it, and no mapping code changed for it.
fast = {'id':'SPEC-fast','status':'closed','labels':['ceremony:fast']}
got = classify(['ceremony:fast'])
assert (got.kind,got.change,got.task,got.diagnostics)==('unmapped',None,None,())
assert m.mapping(fast)==(None,None)
assert classify(['ceremony:fast',change]).kind=='invalid', 'the label must not repair a broken pair'
tasks={'TASK-A-001':{'change':'alpha','file':None,'title':'t'}}
mapped={'id':'SPEC-map','status':'closed','labels':[change,task],'dependencies':[]}
with patch.object(m,'task_map',return_value=(tasks,[])), patch.object(m,'beads',return_value=[mapped,fast]), patch.object(m,'limbo_warnings',return_value=[]):
    _tasks,returned,problems,warnings=m.validate()
    assert returned==[mapped,fast] and problems==[], problems
    _t,_i,diagnostics,_w=m.mapping_audit()
    plans,quarantined=m.reconciliation_plan(tasks,[mapped,fast],diagnostics)
    assert plans=={'alpha':[mapped]} and not quarantined, 'sync must plan only the mapped Bead'
# Completion and archive readiness: the same answer with and without the Bead,
# closed or still open.
for extra in ([], [fast], [dict(fast,status='open')], [dict(fast,status='blocked')]):
    assert m.change_completion('alpha',tasks,[mapped]+extra).complete
    assert m.archive_ready_changes(tasks,[mapped]+extra)==['alpha']
    opened=dict(mapped,status='open')
    assert not m.change_completion('alpha',tasks,[opened]+extra).complete
    assert m.archive_ready_changes(tasks,[opened]+extra)==[]
# beads-owned-status Decision 6: the change epic (classified in plan_records_test.py) satisfies no
# task, the audit reports two epics of one change naming both, and archive readiness ignores
# an open epic.
epic = {'id':'SPEC-epic','status':'open','labels':[change,'openspec:epic'],'dependencies':[]}
with patch.object(m,'task_map',return_value=(tasks,[])), patch.object(m,'beads',return_value=[mapped,epic]), patch.object(m,'limbo_warnings',return_value=[]):
    _tasks,_returned,problems,_warnings=m.validate()
    assert problems==[], problems
    _t,_i,diagnostics,_w=m.mapping_audit()
    plans,quarantined=m.reconciliation_plan(tasks,[mapped,epic],diagnostics)
    assert plans=={'alpha':[mapped]} and not quarantined
twin = dict(epic, id='SPEC-epic2')
with patch.object(m,'task_map',return_value=(tasks,[])), patch.object(m,'beads',return_value=[mapped,epic,twin]), patch.object(m,'limbo_warnings',return_value=[]):
    _tasks,_returned,problems,_warnings=m.validate()
    assert problems==['change alpha has more than one epic: SPEC-epic, SPEC-epic2'], problems
    _t,_i,diagnostics,_w=m.mapping_audit()
    blocking,_left=m.scoped_mapping_selection(diagnostics,'alpha')
    assert [d.bead_ids for d in blocking]==[('SPEC-epic','SPEC-epic2')], blocking
    assert m.scoped_mapping_selection(diagnostics,'beta')[0]==[], 'two epics of alpha must not block beta'
assert m.change_completion('alpha',tasks,[mapped,epic]).complete
assert m.archive_ready_changes(tasks,[mapped,epic])==['alpha']
assert not m.change_completion('alpha',tasks,[epic]).complete, 'an epic alone satisfies no task'
print('Bead mapping: mapped/followup/unmapped, inherited duplicates, illegal combinations and typed scoped diagnostics passed; '
      'a fast-lane Bead is a valid unmapped Bead for validate, sync, completion and archive readiness; '
      'a change epic is valid, two epics are a scoped defect, and an open epic never holds back the archive')
PY
