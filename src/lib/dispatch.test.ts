import { test } from "node:test";
import assert from "node:assert/strict";
import { triggerWorker } from "./dispatch.ts";

test("skips without token", async () => {
  delete process.env.GITHUB_DISPATCH_TOKEN;
  assert.equal(await triggerWorker(), "skipped");
});
test("calls workflow_dispatch with token", async () => {
  process.env.GITHUB_DISPATCH_TOKEN = "t";
  let seen: any;
  globalThis.fetch = (async (url: string, init: any) => { seen = { url, init }; return new Response(null, { status: 204 }); }) as any;
  assert.equal(await triggerWorker(), "triggered");
  assert.equal(seen.url, "https://api.github.com/repos/harper-chen/threads-analyzer/actions/workflows/worker.yml/dispatches");
  assert.equal(seen.init.headers.authorization, "Bearer t");
  assert.deepEqual(JSON.parse(seen.init.body), { ref: "main" });
});
test("reports failure without throwing", async () => {
  process.env.GITHUB_DISPATCH_TOKEN = "t";
  globalThis.fetch = (async () => new Response("bad", { status: 403 })) as any;
  const orig = console.error; console.error = () => {};
  assert.equal(await triggerWorker(), "failed");
  globalThis.fetch = (async () => { throw new Error("network"); }) as any;
  assert.equal(await triggerWorker(), "failed");
  console.error = orig;
});
