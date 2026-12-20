// TASK-AJS-001: the action body rules and their parser, pinned literally before they move out of
// actions.js (architecture-improvements-39). Small (pure): each row is an action name, the exact
// request body and the exact result of parseActionBody through the old import path: every
// action's refusal of an unknown key, a missing required key and a field over its limit, the
// unknown action, the size limits at their edge and the session.intervene steer/stop cross-check.
// A run of 64 or more equal characters is written `<c*n>`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseActionBody } from '../server/actions.js';
import * as body from '../server/action-body.js';
import * as actions from '../server/actions.js';

const expand = (text) => text.replace(/<(.)\*(\d+)>/g, (_, char, count) => char.repeat(Number(count)));

const CASES = [
  ["ticket.plan", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.plan takes only idempotency_key, ticket"}],
  ["ticket.release", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.release takes only idempotency_key, ticket, plan_commit, tasks, access, max_leads"}],
  ["ticket.release", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"plan_commit\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "plan_commit breaks the limit of ticket.release"}],
  ["ticket.release", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"tasks\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "tasks breaks the limit of ticket.release"}],
  ["ticket.release", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"access\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "access breaks the limit of ticket.release"}],
  ["ticket.release", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"max_leads\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "max_leads breaks the limit of ticket.release"}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.create takes only idempotency_key, title, description, type, priority"}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.create needs title"}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"title\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "title breaks the limit of ticket.create"}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"title\":\"<x*20000>\",\"description\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "title breaks the limit of ticket.create"}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"title\":\"<x*20000>\",\"type\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "title breaks the limit of ticket.create"}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"title\":\"<x*20000>\",\"priority\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "title breaks the limit of ticket.create"}],
  ["ticket.move", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.move takes only idempotency_key, ticket, to, reason"}],
  ["ticket.move", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.move needs to"}],
  ["ticket.move", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"to\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "to breaks the limit of ticket.move"}],
  ["ticket.move", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"to\":\"<x*20000>\",\"reason\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "to breaks the limit of ticket.move"}],
  ["ticket.order", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.order takes only idempotency_key, ticket, position, other, priority"}],
  ["ticket.order", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.order needs one of position, priority"}],
  ["ticket.order", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"position\":\"<x*20000>\",\"priority\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "position breaks the limit of ticket.order"}],
  ["ticket.order", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"position\":\"<x*20000>\",\"priority\":\"<x*20000>\",\"other\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "position breaks the limit of ticket.order"}],
  ["ticket.order", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"position\":\"<x*20000>\",\"priority\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "position breaks the limit of ticket.order"}],
  ["ticket.accept", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.accept takes only idempotency_key, ticket"}],
  ["ticket.rework", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.rework takes only idempotency_key, ticket"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.settings takes only idempotency_key, tier, agent, model, effort, start_lead"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.settings needs tier, agent"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"tier\":\"<x*20000>\",\"agent\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.settings needs one of model, effort"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"tier\":\"<x*20000>\",\"agent\":\"<x*20000>\",\"model\":\"<x*20000>\",\"effort\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "tier breaks the limit of ticket.settings"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"tier\":\"<x*20000>\",\"agent\":\"<x*20000>\",\"model\":\"<x*20000>\",\"effort\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "tier breaks the limit of ticket.settings"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"tier\":\"<x*20000>\",\"agent\":\"<x*20000>\",\"model\":\"<x*20000>\",\"effort\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "tier breaks the limit of ticket.settings"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"tier\":\"<x*20000>\",\"agent\":\"<x*20000>\",\"model\":\"<x*20000>\",\"effort\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "tier breaks the limit of ticket.settings"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"tier\":\"<x*20000>\",\"agent\":\"<x*20000>\",\"model\":\"<x*20000>\",\"effort\":\"<x*20000>\",\"start_lead\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "tier breaks the limit of ticket.settings"}],
  ["ticket.roadmap", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.roadmap takes only idempotency_key, change, placement, step, version"}],
  ["ticket.roadmap", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.roadmap needs change, placement, step, version"}],
  ["ticket.roadmap", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"change\":\"<x*20000>\",\"placement\":\"<x*20000>\",\"step\":\"<x*20000>\",\"version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "change breaks the limit of ticket.roadmap"}],
  ["ticket.roadmap", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"change\":\"<x*20000>\",\"placement\":\"<x*20000>\",\"step\":\"<x*20000>\",\"version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "change breaks the limit of ticket.roadmap"}],
  ["ticket.roadmap", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"change\":\"<x*20000>\",\"placement\":\"<x*20000>\",\"step\":\"<x*20000>\",\"version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "change breaks the limit of ticket.roadmap"}],
  ["ticket.roadmap", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"change\":\"<x*20000>\",\"placement\":\"<x*20000>\",\"step\":\"<x*20000>\",\"version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "change breaks the limit of ticket.roadmap"}],
  ["ticket.queue", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.queue takes only idempotency_key, op, version, roadmap_version, change, position, other"}],
  ["ticket.queue", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.queue needs op, version"}],
  ["ticket.queue", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.queue"}],
  ["ticket.queue", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.queue"}],
  ["ticket.queue", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\",\"roadmap_version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.queue"}],
  ["ticket.queue", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\",\"change\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.queue"}],
  ["ticket.queue", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\",\"position\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.queue"}],
  ["ticket.queue", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\",\"other\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.queue"}],
  ["ticket.automation", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.automation takes only idempotency_key, op, version, policy, reason, target, digest"}],
  ["ticket.automation", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.automation needs op, version"}],
  ["ticket.automation", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.automation"}],
  ["ticket.automation", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.automation"}],
  ["ticket.automation", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\",\"policy\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.automation"}],
  ["ticket.automation", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\",\"reason\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.automation"}],
  ["ticket.automation", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\",\"target\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.automation"}],
  ["ticket.automation", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"op\":\"<x*20000>\",\"version\":\"<x*20000>\",\"digest\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "op breaks the limit of ticket.automation"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.answer takes only idempotency_key, session, instance, bead, observation, kind, option, text"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.answer needs session, instance, bead, observation, kind"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"observation\":\"<x*20000>\",\"kind\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.answer needs one of option, text"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"observation\":\"<x*20000>\",\"kind\":\"<x*20000>\",\"option\":\"<x*20000>\",\"text\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session breaks the limit of ticket.answer"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"observation\":\"<x*20000>\",\"kind\":\"<x*20000>\",\"option\":\"<x*20000>\",\"text\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session breaks the limit of ticket.answer"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"observation\":\"<x*20000>\",\"kind\":\"<x*20000>\",\"option\":\"<x*20000>\",\"text\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session breaks the limit of ticket.answer"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"observation\":\"<x*20000>\",\"kind\":\"<x*20000>\",\"option\":\"<x*20000>\",\"text\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session breaks the limit of ticket.answer"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"observation\":\"<x*20000>\",\"kind\":\"<x*20000>\",\"option\":\"<x*20000>\",\"text\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session breaks the limit of ticket.answer"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"observation\":\"<x*20000>\",\"kind\":\"<x*20000>\",\"option\":\"<x*20000>\",\"text\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session breaks the limit of ticket.answer"}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"observation\":\"<x*20000>\",\"kind\":\"<x*20000>\",\"option\":\"<x*20000>\",\"text\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session breaks the limit of ticket.answer"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "session.intervene takes only idempotency_key, action, session, instance, bead, task, confirmed, text, worktree"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session.intervene needs action, session, instance, bead, task, confirmed"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"action\":\"<x*20000>\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"task\":\"<x*20000>\",\"confirmed\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"action\":\"<x*20000>\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"task\":\"<x*20000>\",\"confirmed\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"action\":\"<x*20000>\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"task\":\"<x*20000>\",\"confirmed\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"action\":\"<x*20000>\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"task\":\"<x*20000>\",\"confirmed\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"action\":\"<x*20000>\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"task\":\"<x*20000>\",\"confirmed\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"action\":\"<x*20000>\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"task\":\"<x*20000>\",\"confirmed\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"action\":\"<x*20000>\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"task\":\"<x*20000>\",\"confirmed\":\"<x*20000>\",\"text\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"action\":\"<x*20000>\",\"session\":\"<x*20000>\",\"instance\":\"<x*20000>\",\"bead\":\"<x*20000>\",\"task\":\"<x*20000>\",\"confirmed\":\"<x*20000>\",\"worktree\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
  ["ticket.reject", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"bogus\":1}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.reject takes only idempotency_key, ticket, note, return_path"}],
  ["ticket.reject", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket.reject needs note"}],
  ["ticket.reject", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"note\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "note breaks the limit of ticket.reject"}],
  ["ticket.reject", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"note\":\"<x*20000>\",\"return_path\":\"<x*20000>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "note breaks the limit of ticket.reject"}],
  ["ticket.nothing", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 404, "code": "unknown_action", "message": "there is no action of that name"}],
  ["Bad Name", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "an action needs its name"}],
  ["ticket.plan", "[1]", {"ok": false, "status": 400, "code": "bad_request", "message": "an action takes a JSON object"}],
  ["ticket.plan", "", {"ok": false, "status": 400, "code": "bad_request", "message": "an action takes a JSON object"}],
  ["ticket.plan", "{\"idempotency_key\":\"x\",\"ticket\":\"A\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "idempotency_key must be a lower-case UUID"}],
  ["ticket.plan", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"-bad\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "ticket must be a ticket id"}],
  ["ticket.plan", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\"}", {"ok": true, "ticket": "SPEC-abc", "key": "0123abcd-0123-4abc-8def-0123456789ab", "planCommit": null, "params": {}}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"title\":\"<a*200>\",\"description\":\"line\\n\\ttab\",\"type\":\"bug\",\"priority\":4}", {"ok": true, "ticket": "new", "key": "0123abcd-0123-4abc-8def-0123456789ab", "planCommit": null, "params": {"title": "<a*200>", "description": "line\n\ttab", "type": "bug", "priority": 4}}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"title\":\"<a*201>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "title breaks the limit of ticket.create"}],
  ["ticket.create", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"title\":\"a\u200b\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "title breaks the limit of ticket.create"}],
  ["ticket.release", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"plan_commit\":\"abcdef0\",\"tasks\":[\"TASK-A-1\"],\"access\":\"full-access\",\"max_leads\":5}", {"ok": true, "ticket": "SPEC-abc", "key": "0123abcd-0123-4abc-8def-0123456789ab", "planCommit": "abcdef0", "params": {"tasks": ["TASK-A-1"], "access": "full-access", "max_leads": 5}}],
  ["ticket.release", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"tasks\":[\"TASK-A-1\",\"TASK-A-1\"]}", {"ok": false, "status": 400, "code": "bad_request", "message": "tasks breaks the limit of ticket.release"}],
  ["ticket.release", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"max_leads\":6}", {"ok": false, "status": 400, "code": "bad_request", "message": "max_leads breaks the limit of ticket.release"}],
  ["ticket.settings", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"tier\":\"complex\",\"agent\":\"codex\",\"effort\":\"high\"}", {"ok": true, "ticket": "settings", "key": "0123abcd-0123-4abc-8def-0123456789ab", "planCommit": null, "params": {"tier": "complex", "agent": "codex", "effort": "high"}}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"s\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-a\",\"observation\":\"000000000000000000000000\",\"kind\":\"free\",\"text\":\"<x*4096>\"}", {"ok": true, "ticket": "answer", "key": "0123abcd-0123-4abc-8def-0123456789ab", "planCommit": null, "params": {"session": "s", "instance": "0123456789abcdef", "bead": "SPEC-a", "observation": "000000000000000000000000", "kind": "free", "text": "<x*4096>"}}],
  ["ticket.answer", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"s\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-a\",\"observation\":\"000000000000000000000000\",\"kind\":\"free\",\"text\":\"<x*4097>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "text breaks the limit of ticket.answer"}],
  ["ticket.reject", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"note\":\"<n*4096>\",\"return_path\":\"leads\"}", {"ok": true, "ticket": "SPEC-abc", "key": "0123abcd-0123-4abc-8def-0123456789ab", "planCommit": null, "params": {"note": "<n*4096>", "return_path": "leads"}}],
  ["ticket.reject", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"note\":\"<n*4097>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "note breaks the limit of ticket.reject"}],
  ["ticket.move", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"ticket\":\"SPEC-abc\",\"to\":\"closed\",\"reason\":\"<r*1025>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "reason breaks the limit of ticket.move"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":true,\"action\":\"steer\",\"text\":\"go on\"}", {"ok": true, "ticket": "SPEC-abc", "key": "0123abcd-0123-4abc-8def-0123456789ab", "planCommit": null, "params": {"action": "steer", "session": "sf-lead-x", "instance": "0123456789abcdef", "bead": "SPEC-abc", "task": "TASK-AJS-001", "confirmed": true, "text": "go on"}}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":true,\"action\":\"stop\",\"worktree\":\"<a*64>\"}", {"ok": true, "ticket": "SPEC-abc", "key": "0123abcd-0123-4abc-8def-0123456789ab", "planCommit": null, "params": {"action": "stop", "session": "sf-lead-x", "instance": "0123456789abcdef", "bead": "SPEC-abc", "task": "TASK-AJS-001", "confirmed": true, "worktree": "<a*64>"}}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":true,\"action\":\"steer\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session.intervene needs only the fields for its confirmed action"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":true,\"action\":\"steer\",\"text\":\"a\",\"worktree\":\"<a*64>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session.intervene needs only the fields for its confirmed action"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":true,\"action\":\"stop\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session.intervene needs only the fields for its confirmed action"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":true,\"action\":\"stop\",\"worktree\":\"<a*64>\",\"text\":\"a\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "session.intervene needs only the fields for its confirmed action"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":false,\"action\":\"steer\",\"text\":\"a\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "confirmed breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":true,\"action\":\"steer\",\"text\":\"<y*2049>\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "text breaks the limit of session.intervene"}],
  ["session.intervene", "{\"idempotency_key\":\"0123abcd-0123-4abc-8def-0123456789ab\",\"session\":\"sf-lead-x\",\"instance\":\"0123456789abcdef\",\"bead\":\"SPEC-abc\",\"task\":\"TASK-AJS-001\",\"confirmed\":true,\"action\":\"pause\",\"text\":\"a\"}", {"ok": false, "status": 400, "code": "bad_request", "message": "action breaks the limit of session.intervene"}],
];

test('parseActionBody keeps every pinned rule, refusal and limit', () => {
  for (const [name, input, expected] of CASES) {
    const result = parseActionBody(Buffer.from(expand(input)), name);
    assert.deepEqual(result, JSON.parse(expand(JSON.stringify(expected))), `${name} ${input.slice(0, 120)}`);
  }
  assert.equal(CASES.length, 105);
});

test('the rules live in action-body.js and actions.js re-exports the identical surface', () => {
  for (const [name, value] of Object.entries(body)) assert.equal(actions[name], value, name);
  assert.equal(Object.keys(body).length, 40);
  assert.equal(Object.keys(actions).length, 48);
  assert.equal(Object.keys(body.BODY_RULES).length, 17);
  for (const [name, input, expected] of CASES) {
    assert.deepEqual(body.parseActionBody(Buffer.from(expand(input)), name), JSON.parse(expand(JSON.stringify(expected))));
  }
});

test('action-body.js imports only the automation table, the hidden-character check and the body rule', () => {
  const source = readFileSync(new URL('../server/action-body.js', import.meta.url), 'utf8');
  const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ['../web/bead-id.js', '../web/chat-text-rules.js', '../web/hidden-chars.js', '../web/session-name.js', './automation-rules.js', './body-doc.js']);
  assert.doesNotMatch(source, /actions\.js'|node:|process\./);
});

// TASK-CIM-005: a Console-started Planner session's start and stop, posted on the owner's planner path.
test('session.start and session.stop take only their confirmed, bounded fields', () => {
  const KEY = '0123abcd-0123-4abc-8def-0123456789ab';
  const start = (over) => parseActionBody(Buffer.from(JSON.stringify({ idempotency_key: KEY, agent: 'pi', tier: 'standard',
    text: 'Eine Idee', confirmed: true, ...over })), 'session.start');
  const ok = start({});
  assert.equal(ok.ok, true);
  assert.equal(ok.ticket, 'session-start', 'one start at a time');
  assert.deepEqual(ok.params, { agent: 'pi', tier: 'standard', text: 'Eine Idee', confirmed: true });
  assert.equal(start({ text: 'a\nb\tc' }).ok, true);
  assert.equal(start({ text: 'ä'.repeat(2048) }).ok, true);
  for (const over of [{ agent: 'agy' }, { tier: 'max' }, { confirmed: false }, { confirmed: 'true' }, { text: ' \n ' },
    { text: 'ä'.repeat(2049) }, { text: 'a\u202eb' }, { text: '/clear' }, { text: ' !ls' }, { full_access: true },
    { ticket: 'SPEC-abc' }]) {
    assert.equal(start(over).ok, false, JSON.stringify(over).slice(0, 40));
  }
  assert.equal(start({ agent: undefined }).message, 'session.start needs agent');
  const stop = (over) => parseActionBody(Buffer.from(JSON.stringify({ idempotency_key: KEY,
    session: 'nogg-planning-console-0a1b2c3d', instance: '2026-12-20T11:59:00.123+00:00', confirmed: true, ...over })), 'session.stop');
  assert.equal(stop({}).ok, true);
  assert.equal(stop({}).ticket, 'session-stop');
  for (const over of [{ session: '../x' }, { instance: '' }, { instance: '1'.repeat(51) }, { instance: 'now; rm' },
    { confirmed: false }, { text: 'x' }]) {
    assert.equal(stop(over).ok, false, JSON.stringify(over));
  }
});
