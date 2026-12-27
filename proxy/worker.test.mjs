// Run with: node --test proxy/
import { test } from "node:test";
import assert from "node:assert/strict";
import { handle } from "./worker.mjs";

const env = { ALLOWED_ORIGINS: "https://arjunwadkarajay.github.io,http://localhost:5173" };

function mockUpstream(seen) {
  return async (url, init) => {
    seen.push({ url, method: init.method, key: init.headers.get("api-subscription-key") });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json", "retry-after": "5" } });
  };
}

test("refuses origins that are not listed", async () => {
  const res = await handle(new Request("https://proxy.example/doc-ai/v1/job/parse", { method: "POST", headers: { Origin: "https://evil.example" } }), env, mockUpstream([]));
  assert.equal(res.status, 403);
});

test("answers the browser's preflight for an allowed origin", async () => {
  const res = await handle(new Request("https://proxy.example/v1/chat/completions", { method: "OPTIONS", headers: { Origin: "http://localhost:5173" } }), env, mockUpstream([]));
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173");
  assert.match(res.headers.get("Access-Control-Allow-Headers"), /api-subscription-key/);
});

test("forwards the path, query and key to Sarvam and adds CORS headers", async () => {
  const seen = [];
  const res = await handle(
    new Request("https://proxy.example/doc-ai/v1/job/abc/status?x=1", { method: "GET", headers: { Origin: "https://arjunwadkarajay.github.io", "api-subscription-key": "k123" } }),
    env,
    mockUpstream(seen),
  );
  assert.equal(seen[0].url, "https://api.sarvam.ai/doc-ai/v1/job/abc/status?x=1");
  assert.equal(seen[0].key, "k123");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://arjunwadkarajay.github.io");
  assert.equal(res.headers.get("Retry-After"), "5");
  assert.deepEqual(await res.json(), { ok: true });
});

test("rejects methods other than GET, POST and OPTIONS", async () => {
  const res = await handle(new Request("https://proxy.example/x", { method: "DELETE", headers: { Origin: "http://localhost:5173" } }), env, mockUpstream([]));
  assert.equal(res.status, 405);
});
