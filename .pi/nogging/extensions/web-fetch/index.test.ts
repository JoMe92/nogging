import { test } from "node:test";
import assert from "node:assert/strict";
import { create, webFetchAllowed } from "./index.ts";

type Env = Record<string, string | undefined>;

const TRUSTED: Env = { NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_ROLE: "lead", NOGG_SESSION_AUTHORITY: "trusted" };

function load(env: Env) {
  const tools = new Map<string, any>();
  const handlers = new Map<string, any>();
  const pi = {
    registerTool: (tool: any) => { tools.set(tool.name, tool); },
    registerCommand: () => { throw new Error("web-fetch registers no command"); },
    on: (name: string, fn: any) => { handlers.set(name, fn); },
  };
  create({ env })(pi as any);
  return { tools, handlers };
}

test("A restricted session has no web tool", () => {
  assert.equal(load({ ...TRUSTED, NOGG_SESSION_AUTHORITY: "restricted" }).tools.size, 0);
});

test("a read-only session has no web tool, even when trusted", () => {
  assert.equal(load({ ...TRUSTED, NOGG_SESSION_READ_ONLY: "1" }).tools.size, 0);
  assert.equal(load({ ...TRUSTED, NOGG_SESSION_READ_ONLY: "yes" }).tools.size, 0);
});

test("a loop session has no web tool, even when trusted", () => {
  assert.equal(load({ ...TRUSTED, NOGG_SESSION_ROLE: "loop" }).tools.size, 0);
});

test("a missing or unknown authority fails closed", () => {
  assert.equal(load({ NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_ROLE: "lead" }).tools.size, 0);
  assert.equal(load({ ...TRUSTED, NOGG_SESSION_AUTHORITY: "TRUSTED" }).tools.size, 0);
  assert.equal(load({ ...TRUSTED, NOGG_SESSION_AUTHORITY: "" }).tools.size, 0);
  // Standalone Pi has no Nogging authority to check, so it gets no tool either.
  assert.equal(load({}).tools.size, 0);
});

test("the gate allows only a trusted, writable, non-loop session", () => {
  assert.equal(webFetchAllowed(TRUSTED), true);
  assert.equal(webFetchAllowed({ ...TRUSTED, NOGG_SESSION_READ_ONLY: "0" }), true);
  assert.equal(webFetchAllowed({ ...TRUSTED, NOGG_SESSION_READ_ONLY: "" }), true);
  assert.equal(webFetchAllowed({ ...TRUSTED, NOGG_SESSION_ROLE: "planning" }), true);
  assert.equal(webFetchAllowed({ ...TRUSTED, NOGG_SESSION_ROLE: "specialist:architect" }), true);
  assert.equal(webFetchAllowed({ ...TRUSTED, NOGG_SESSION_AUTHORITY: "restricted" }), false);
  assert.equal(webFetchAllowed({ ...TRUSTED, NOGG_SESSION_READ_ONLY: "1" }), false);
  assert.equal(webFetchAllowed({ ...TRUSTED, NOGG_SESSION_ROLE: "loop" }), false);
});
