import { test } from "node:test";
import assert from "node:assert/strict";
import { create, webFetchAllowed, PARAMETERS } from "./index.ts";

type Env = Record<string, string | undefined>;

const TRUSTED: Env = { NOGG_SESSION_NAME: "sf-lead-x", NOGG_SESSION_ROLE: "lead", NOGG_SESSION_AUTHORITY: "trusted" };

const REGISTRY = Symbol.for("nogging.web-fetch.active");

function load(env: Env, deps: Record<string, unknown> = {}) {
  const tools = new Map<string, any>();
  const handlers = new Map<string, any>();
  const pi = {
    registerTool: (tool: any) => { tools.set(tool.name, tool); },
    registerCommand: () => { throw new Error("web-fetch registers no command"); },
    on: (name: string, fn: any) => { handlers.set(name, fn); },
  };
  create({ env, ...deps })(pi as any);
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

test("a trusted session gets web_fetch with a url and an optional max_chars", async () => {
  const { tools, handlers } = load(TRUSTED);
  try {
    const tool = tools.get("web_fetch");
    assert.ok(tool, "web_fetch is registered");
    assert.deepEqual(tool.parameters, PARAMETERS);
    assert.deepEqual(PARAMETERS.required, ["url"]);
    assert.equal(PARAMETERS.additionalProperties, false);
    assert.equal(tool.annotations.readOnlyHint, true);
  } finally {
    await handlers.get("session_shutdown")?.();
  }
});

test("A page is read as text through the tool", async () => {
  const deps = {
    resolve: async () => [{ address: "93.184.216.34", family: 4 }],
    transport: async () => ({
      status: 200,
      headers: { "content-type": "text/html" },
      body: (async function* () { yield Buffer.from("<html><style>p{}</style><p>Hello&nbsp;world</p><script>x()</script></html>"); })(),
      close() {},
    }),
  };
  const { tools, handlers } = load(TRUSTED, deps);
  try {
    const result = await tools.get("web_fetch").execute("call-1", { url: "https://example.com/" }, undefined, undefined, {});
    assert.equal(result.content[0].text, "https://example.com/ (text/html)\n\nHello world");
    assert.equal(result.details.status, 200);
    const refused = tools.get("web_fetch").execute("call-2", { url: "http://10.0.0.5/" }, undefined, undefined, {});
    await assert.rejects(refused, /private address/);
  } finally {
    await handlers.get("session_shutdown")?.();
  }
});

test("a second activation in one process registers nothing until shutdown", async () => {
  const first = load(TRUSTED);
  assert.equal(load(TRUSTED).tools.size, 0);
  await first.handlers.get("session_shutdown")();
  assert.equal((globalThis as any)[REGISTRY], undefined);
  const again = load(TRUSTED);
  assert.equal(again.tools.size, 1);
  await again.handlers.get("session_shutdown")();
});
