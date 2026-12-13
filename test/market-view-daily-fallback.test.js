import assert from "node:assert/strict";
import test from "node:test";
import handler from "../api/market-view/daily-fallback.js";
import {
  readDailyMarketViewSnapshot,
  vietnamDateKey,
} from "../src/market-view/daily-snapshot.js";

process.env.CRON_SECRET = "test-cron-secret";
process.env.SUPABASE_URL = "test-project";
process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_test_key_for_mock_snapshot_store";
process.env.MARKET_VIEW_GITHUB_TOKEN = "test-github-token";

const authorized = { authorization: "Bearer test-cron-secret" };

async function invoke({ method = "GET", headers = authorized } = {}) {
  const response = {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.code = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
  };
  return handler({ method, headers }, response);
}

test("daily lookup uses both Vietnam day bounds and finds a usable report regardless of source", async (t) => {
  assert.equal(vietnamDateKey(new Date("2026-12-09T16:59:59Z")), "2026-12-09");
  assert.equal(vietnamDateKey(new Date("2026-12-09T17:00:00Z")), "2026-12-10");
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    assert.deepEqual(url.searchParams.getAll("created_at"), [
      "lt.2026-12-10T17:00:00.000Z",
      "gte.2026-12-09T17:00:00.000Z",
    ]);
    assert.equal(url.searchParams.has("source"), false);
    return Response.json([
      { id: "incomplete", report: "Report", normalized: { source_errors: [{ source: "positions" }] } },
      { id: "blank", report: "  " },
      { id: "manual", source: "live", report: "Report", normalized: { source_errors: [{ source: "trader-orders" }] } },
    ]);
  });
  const snapshot = await readDailyMarketViewSnapshot("2026-12-10");
  assert.equal(snapshot.id, "manual");
  assert.equal(snapshot.quality.status, "partial-orders");
});

test("fallback rejects unauthorized or unsupported requests without calling upstream", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    assert.fail("Upstream must not be called");
  });
  assert.equal((await invoke({ headers: {} })).code, 401);
  assert.equal((await invoke({ method: "POST" })).code, 405);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("fallback skips dispatch when today's report exists or snapshot lookup fails", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async (input) => {
    assert.equal(new URL(input).hostname, "test-project.supabase.co");
    return Response.json([{ id: "manual", source: "live", report: "Report" }]);
  });
  const skipped = await invoke();
  assert.equal(skipped.code, 200);
  assert.equal(skipped.payload.status, "already_present");
  assert.equal(skipped.payload.snapshotId, "manual");

  fetchMock.mock.mockImplementation(async () => Response.json({ message: "Upstream unavailable" }, { status: 503 }));
  const failed = await invoke();
  assert.equal(failed.code, 503);
  assert.equal(failed.payload.status, "snapshot_lookup_failed");
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("fallback dispatches the daily workflow when Supabase has no qualifying snapshot", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input);
    if (url.hostname === "test-project.supabase.co") return Response.json([]);

    assert.equal(url.origin, "https://api.github.com");
    assert.equal(url.pathname, "/repos/trooperisme/market_view/actions/workflows/market-view-daily.yml/dispatches");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer test-github-token");
    assert.equal(options.headers["X-GitHub-Api-Version"], "2026-03-10");
    assert.deepEqual(JSON.parse(options.body), {
      ref: "main",
      inputs: { snapshot_date: vietnamDateKey() },
    });
    return Response.json({ workflow_run_id: 12345 });
  });

  const response = await invoke();
  assert.equal(response.code, 202);
  assert.equal(response.payload.status, "dispatched");
  assert.equal(response.payload.runId, 12345);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("fallback reports a rejected dispatch and does not retry an ambiguous dispatch", async (t) => {
  let rejected = true;
  const fetchMock = t.mock.method(globalThis, "fetch", async (input) => {
    if (new URL(input).hostname === "test-project.supabase.co") return Response.json([]);
    if (rejected) return Response.json({ message: "Token lacks permission" }, { status: 403 });
    throw new TypeError("Connection lost");
  });

  const denied = await invoke();
  assert.equal(denied.code, 502);
  assert.equal(denied.payload.status, "dispatch_rejected");

  rejected = false;
  const unknown = await invoke();
  assert.equal(unknown.code, 502);
  assert.equal(unknown.payload.status, "dispatch_unconfirmed");
  assert.equal(fetchMock.mock.callCount(), 4);
});
