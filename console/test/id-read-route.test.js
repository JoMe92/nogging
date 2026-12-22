import test from 'node:test';
import assert from 'node:assert/strict';
import ticket from '../server/routes/ticket.js';
import diff from '../server/routes/diff.js';
import workRecord from '../server/routes/work-record.js';
import plan from '../server/routes/plan.js';

const unknownTicket = ['unknown_ticket', 'no ticket has that id'];
const unknownChange = ['unknown_change', 'no change of that name is on local develop'];
const invalidBead = ['invalid_bead', 'that is no Bead id'];
const cases = [
  {
    route: ticket, verb: 'ticket', param: 'id', path: '/tickets/SPEC-123',
    malformed: unknownTicket, missing: [unknownTicket],
    unavailable: 'the ticket detail is not available',
    busy: 'too many detail reads at once; try again',
    failed: 'nogg could not read this ticket',
  },
  {
    route: diff, verb: 'diff', param: 'bead', path: '/diffs/SPEC-123',
    malformed: invalidBead, missing: [invalidBead, ['no_work', 'no work of that Bead was found']],
    unavailable: 'the diff reader is not available',
    busy: 'too many diff reads at once; try again',
    failed: 'nogg could not read the changes',
  },
  {
    route: workRecord, verb: 'work-record', param: 'id', path: '/tickets/SPEC-123/work-record',
    malformed: unknownTicket, missing: [unknownTicket],
    unavailable: 'the work record is not available',
    busy: 'too many work-record reads at once; try again',
    failed: 'nogg could not read the work record',
  },
  {
    route: plan, verb: 'plan', param: 'change', path: '/plans/read-plan',
    malformed: unknownChange, missing: [unknownChange],
    unavailable: 'the plan reader is not available',
    busy: 'too many plan reads at once; try again',
    failed: 'nogg could not read the plan',
  },
];

function refusal(status, code, message, headers) {
  return { status, body: { error: { code, message } }, headers };
}

for (const row of cases) {
  const { route, verb, param } = row;
  const path = `/api/v1${row.path}`;
  const id = route === plan ? 'read-plan' : 'SPEC-123';

  async function request(call, method = 'GET', pathname = path) {
    const replies = [];
    await route.handle({
      params: route.match(pathname), req: { method }, deps: { nogg: call && { call } },
      sendJson(status, body, headers) { replies.push({ status, body, headers }); },
    });
    assert.equal(replies.length, 1);
    return replies[0];
  }

  test(`${verb}: match and refuse before reading`, async () => {
    assert.equal(route.name, verb);
    assert.equal(route.auth, true);
    assert.deepEqual(route.methods, ['GET', 'HEAD']);
    assert.deepEqual(route.match(path), { [param]: id });
    assert.equal(route.match(`${path}/extra`), null);
    assert.deepEqual(await request(null, 'HEAD', path.replace(id, '%ZZ')), refusal(404, ...row.malformed));
    assert.deepEqual(await request(null, 'HEAD'), refusal(503, 'unavailable', row.unavailable));
    assert.deepEqual(await request(assert.fail, 'HEAD'), { status: 200, body: {}, headers: undefined });
  });

  test(`${verb}: read once and wrap the result`, async () => {
    const calls = [];
    const data = { value: 42 };
    const reply = await request((...args) => { calls.push(args); return data; });
    assert.deepEqual(calls, [[verb, [id]]]);
    const fetched_at = new Date(reply.body.fetched_at).toISOString();
    assert.deepEqual(reply, { status: 200, body: { fetched_at, data }, headers: undefined });
  });

  test(`${verb}: map errors and release all four slots`, async () => {
    for (const [code, message] of row.missing) {
      assert.deepEqual(await request(() => Promise.reject({ code })), refusal(404, code, message));
    }
    if (route === ticket) {
      assert.deepEqual(await request(() => Promise.reject({ code: 'timeout' })),
        refusal(502, 'timeout', 'nogg did not answer in time'));
    }
    assert.deepEqual(await request(() => { throw Object.assign(new Error(), { code: 'other' }); }),
      refusal(502, 'source_error', row.failed));

    const gate = Promise.withResolvers();
    const pending = Array.from({ length: 4 }, () => request(() => gate.promise));
    try {
      assert.deepEqual(await request(assert.fail), refusal(429, 'busy', row.busy, { 'Retry-After': '1' }));
      assert.deepEqual(await request(assert.fail, 'HEAD'), { status: 200, body: {}, headers: undefined });
    } finally {
      gate.resolve({});
      for (const reply of await Promise.all(pending)) assert.equal(reply.status, 200);
    }
  });
}
