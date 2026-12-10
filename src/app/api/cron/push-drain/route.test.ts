/**
 * /api/cron/push-drain (Dec 9, 2026; plan Wave 4A), run for real on
 * stand-ins. The rules:
 *
 *  - only with `Authorization: Bearer <CRON_SECRET>`, or with the database's
 *    token (Bearer + exactly 64 lowercase hex) that push_drain_token_ok
 *    answers a strict true for: anything else is a 401 and the drain never
 *    runs; a token of the wrong shape never reaches the database;
 *  - no service key is a 503, and the drain never runs;
 *  - GET and POST both drain, once, with the real dispatcher's defaults;
 *  - the answer is counts only: claimed, sent, retry and the skipped TOTAL
 *    (never the reasons, never anything else the summary might carry);
 *  - a drain that throws is a 500 with no detail.
 *
 * Run with:
 *   node --test src/app/api/cron/push-drain/route.test.ts
 *
 * The resolve hook (the me/notifications route.test.ts pattern) swaps
 * "next/server", the dispatcher and the service check for small data:
 * modules over one `globalThis.__pd` world. src/lib/cron/auth.ts is real.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__pd";
const STUBS: Record<string, string> = {
  "next/server": stub(
    "export const NextResponse = { json(body, init) { return { status: (init && init.status) || 200, body, headers: (init && init.headers) || {} }; } };",
  ),
  "@/lib/push/dispatch": stub(
    `export async function drainPushOutbox(opts) { ${W}.drains.push(opts); if (${W}.throws) throw new Error("boom with text"); return ${W}.summary; }`,
  ),
  "@/lib/supabase/service": stub(
    `export function isSupabaseServiceConfigured() { return ${W}.service; }
     export function createSupabaseServiceClient() {
       if (${W}.clientThrows) throw new Error("no client");
       return { async rpc(fn, args) { ${W}.rpcs.push({ fn, args }); if (${W}.rpcThrows) throw new Error("network"); return ${W}.rpc; } };
     }`,
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const found = STUBS[specifier];
    if (found) return { url: found, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

type Answer = { status: number; body: Record<string, unknown>; headers: Record<string, string> };
const routeSpecifier = "./route.ts";
const route = (await import(routeSpecifier)) as {
  GET: (req: Request) => Promise<Answer>;
  POST: (req: Request) => Promise<Answer>;
  dynamic: string;
};

const SECRET = "a-test-secret-of-32-characters!!";

type World = {
  drains: unknown[];
  rpcs: { fn: string; args: Record<string, unknown> }[];
  rpc: { data: unknown; error: unknown };
  rpcThrows: boolean;
  clientThrows: boolean;
  throws: boolean;
  service: boolean;
  summary: Record<string, unknown>;
};
const world = globalThis as unknown as { __pd: World };

function reset(over: Partial<World> = {}) {
  world.__pd = {
    drains: [],
    rpcs: [],
    rpc: { data: false, error: null },
    rpcThrows: false,
    clientThrows: false,
    throws: false,
    service: true,
    summary: { claimed: 7, sent: 4, retry: 1, skipped: { stale: 1, muted: 1 } },
    ...over,
  };
}

function call(method: "GET" | "POST", auth: string | null): Promise<Answer> {
  const headers = new Headers();
  if (auth !== null) headers.set("authorization", auth);
  const req = new Request("https://vibe.test/api/cron/push-drain", { method, headers });
  return method === "GET" ? route.GET(req) : route.POST(req);
}

async function withSecret<T>(secret: string | undefined, fn: () => Promise<T>): Promise<T> {
  const before = process.env.CRON_SECRET;
  if (secret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = secret;
  try {
    return await fn();
  } finally {
    if (before === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = before;
  }
}

// The refusals log a line on purpose; keep the test output clean.
const quiet = <T>(fn: () => Promise<T>) => {
  const original = console.error;
  console.error = () => {};
  return fn().finally(() => {
    console.error = original;
  });
};

test("never cached", () => {
  assert.equal(route.dynamic, "force-dynamic");
});

test("refused without the secret, and the drain never runs", async () => {
  const cases: [string | undefined, string | null][] = [
    [undefined, `Bearer ${SECRET}`], // no secret on the server
    ["short-secret", "Bearer short-secret"], // shorter than 16
    [SECRET, null], // no header
    [SECRET, ""],
    [SECRET, SECRET], // no "Bearer "
    [SECRET, `Bearer ${SECRET}x`],
    [SECRET, "Bearer undefined"],
  ];
  for (const [secret, header] of cases) {
    for (const method of ["GET", "POST"] as const) {
      reset();
      const r = await quiet(() => withSecret(secret, () => call(method, header)));
      assert.equal(r.status, 401, `${method} ${secret} ${header}`);
      assert.deepEqual(r.body, { ok: false, error: "unauthorized" });
      assert.equal(world.__pd.drains.length, 0);
      assert.equal(world.__pd.rpcs.length, 0, "no token shape, no database call");
    }
  }
});

test("no service key: 503 and no drain", async () => {
  reset({ service: false });
  const r = await quiet(() => withSecret(SECRET, () => call("GET", `Bearer ${SECRET}`)));
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { ok: false, error: "unavailable" });
  assert.equal(world.__pd.drains.length, 0);
});

test("GET and POST drain once each and answer counts only", async () => {
  for (const method of ["GET", "POST"] as const) {
    reset({ summary: { claimed: 7, sent: 4, retry: 1, skipped: { stale: 1, muted: 1 }, extra: "never echoed" } });
    const r = await withSecret(SECRET, () => call(method, `Bearer ${SECRET}`));
    assert.equal(r.status, 200, method);
    assert.deepEqual(r.body, { ok: true, claimed: 7, sent: 4, retry: 1, skipped: 2 });
    assert.equal(r.headers["cache-control"], "no-store");
    // The dispatcher's own limit and budget (no options passed).
    assert.equal(world.__pd.drains.length, 1);
    assert.equal(world.__pd.drains[0], undefined);
  }
});

test("an empty outbox answers zeros", async () => {
  reset({ summary: { claimed: 0, sent: 0, retry: 0, skipped: {} } });
  const r = await withSecret(SECRET, () => call("GET", `Bearer ${SECRET}`));
  assert.deepEqual(r.body, { ok: true, claimed: 0, sent: 0, retry: 0, skipped: 0 });
});

test("a drain that throws is a 500 with no detail", async () => {
  reset({ throws: true });
  const r = await quiet(() => withSecret(SECRET, () => call("GET", `Bearer ${SECRET}`)));
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { ok: false, error: "drain_failed" });
});

// ---- Way in 2: the database's own token (push_drain_token_ok) ----

const TOKEN = "0123456789abcdef".repeat(4);

test("the database token drains when push_drain_token_ok answers true", async () => {
  for (const secret of [SECRET, undefined]) {
    for (const method of ["GET", "POST"] as const) {
      reset({ rpc: { data: true, error: null } });
      const r = await withSecret(secret, () => call(method, `Bearer ${TOKEN}`));
      assert.equal(r.status, 200, `${method} ${secret}`);
      assert.deepEqual(r.body, { ok: true, claimed: 7, sent: 4, retry: 1, skipped: 2 });
      assert.deepEqual(world.__pd.rpcs, [{ fn: "push_drain_token_ok", args: { p_token: TOKEN } }]);
      assert.equal(world.__pd.drains.length, 1);
    }
  }
});

test("CRON_SECRET still passes without asking the database", async () => {
  reset({ rpc: { data: true, error: null } });
  const r = await withSecret(SECRET, () => call("POST", `Bearer ${SECRET}`));
  assert.equal(r.status, 200);
  assert.equal(world.__pd.rpcs.length, 0);
});

test("a wrong token, a non-true answer or an error is a 401, and the token is never logged", async () => {
  const answers: { rpc?: World["rpc"]; rpcThrows?: boolean; clientThrows?: boolean }[] = [
    { rpc: { data: false, error: null } },
    { rpc: { data: null, error: null } },
    { rpc: { data: "true", error: null } },
    { rpc: { data: 1, error: null } },
    { rpc: { data: [true], error: null } },
    { rpc: { data: true, error: { code: "42883", message: `function missing ${TOKEN}` } } },
    { rpc: { data: null, error: { code: "PGRST202", message: "x" } } },
    { rpcThrows: true },
    { clientThrows: true },
  ];
  for (const over of answers) {
    reset(over);
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
    try {
      const r = await withSecret(SECRET, () => call("POST", `Bearer ${TOKEN}`));
      assert.equal(r.status, 401, JSON.stringify(over));
      assert.deepEqual(r.body, { ok: false, error: "unauthorized" });
    } finally {
      console.error = original;
    }
    assert.equal(world.__pd.drains.length, 0);
    assert.ok(!logged.join("\n").includes(TOKEN), "the token never reaches the log");
  }
});

test("a token of the wrong shape never calls the database", async () => {
  for (const header of [
    `Bearer ${TOKEN.toUpperCase()}`,
    `Bearer ${TOKEN.slice(0, -1)}`,
    `Bearer ${TOKEN}0`,
    `Bearer ${TOKEN.slice(0, -1)}g`,
    `bearer ${TOKEN}`,
    `Bearer  ${TOKEN}`,
    // (A trailing space is trimmed by Headers itself; auth.test.ts covers the raw string.)
    TOKEN,
    `Basic ${TOKEN}`,
    "Bearer ' or 1=1 --",
  ]) {
    reset({ rpc: { data: true, error: null } });
    const r = await quiet(() => withSecret(SECRET, () => call("POST", header)));
    assert.equal(r.status, 401, header);
    assert.equal(world.__pd.rpcs.length, 0, header);
    assert.equal(world.__pd.drains.length, 0, header);
  }
});

test("no token at all is a 401 with no database call", async () => {
  for (const secret of [SECRET, undefined]) {
    reset({ rpc: { data: true, error: null } });
    const r = await quiet(() => withSecret(secret, () => call("POST", null)));
    assert.equal(r.status, 401);
    assert.equal(world.__pd.rpcs.length, 0);
  }
});

test("a token with no service key is a 401 and nothing is called", async () => {
  reset({ service: false, rpc: { data: true, error: null } });
  const r = await quiet(() => withSecret(SECRET, () => call("POST", `Bearer ${TOKEN}`)));
  assert.equal(r.status, 401);
  assert.equal(world.__pd.rpcs.length, 0);
  assert.equal(world.__pd.drains.length, 0);
});
