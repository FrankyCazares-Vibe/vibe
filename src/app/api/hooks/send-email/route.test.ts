/**
 * POST /api/hooks/send-email, the route itself (send-email-hook.test.ts has
 * everything it decides): what Supabase needs from the answer, and that the
 * proxy in front of every route lets the request through unchanged, asking
 * nobody anything.
 *
 * Run with:
 *   node --test src/app/api/hooks/send-email/route.test.ts
 *
 * WHY THE RESOLVE HOOK: "server-only" is an empty module, Node finds
 * `next/server` only as `next/server.js`, and "@/…" and extensionless imports
 * find their .ts files. The route, the proxy, its session check, its
 * signed-out limiter and the Supabase client are the real ones. `fetch` is a
 * stand-in, and any call the test doesn't expect fails it.
 */

import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test, type TestContext } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC = new URL("../../../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", format: "module", shortCircuit: true };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

// Made up. The proxy's Supabase client needs an address and a key to exist.
const KEY = randomBytes(32);
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://made-up.example.com";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "sb_publishable_made_up";
process.env.SEND_EMAIL_HOOK_SECRET = `v1,whsec_${KEY.toString("base64")}`;
process.env.RESEND_API_KEY = "re_made_up";
process.env.RESEND_FROM = "Vibe <hello@example.com>";
delete process.env.RESEND_BASE_URL;

const routeSpecifier = "./route.ts";
const route = (await import(routeSpecifier)) as typeof import("./route");
const proxySpecifier = "../../../../proxy.ts";
const { proxy, config } = (await import(proxySpecifier)) as typeof import("../../../../proxy");
const { NextRequest } = await import("next/server");

const PATH = "/api/hooks/send-email";
const URL_ = `https://www.example.com${PATH}`;
const EVENT = JSON.stringify({
  user: { email: "name@example.com" },
  email_data: { email_action_type: "signup", token: "00000101", token_hash: "made-up-hash", token_new: "", token_hash_new: "" },
});

function signedHeaders(body: string): Record<string, string> {
  const id = randomUUID();
  const time = String(Math.floor(Date.now() / 1000));
  const mac = createHmac("sha256", KEY).update(`${id}.${time}.${body}`).digest("base64");
  return { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": time, "webhook-signature": `v1,${mac}` };
}

/** Every call made while the test runs. */
function watchFetch(t: TestContext, status = 200): string[] {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    urls.push(url instanceof Request ? url.url : String(url));
    return Response.json({ id: "made-up" }, { status });
  });
  return urls;
}

test("it's POST only, runs on Node, and is never cached", () => {
  assert.deepEqual(Object.keys(route).sort(), ["POST", "dynamic", "maxDuration", "runtime"]);
  assert.equal(route.runtime, "nodejs");
  assert.equal(route.dynamic, "force-dynamic");
  // Longer than Supabase's 5 seconds, short enough that a stuck request can't pile up.
  assert.equal(route.maxDuration, 10);
});

test("every answer is JSON, never cached, and has no retry-after", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  const post = async (body: string, headers: Record<string, string> = signedHeaders(body)) => {
    const res = await route.POST(new Request(URL_, { method: "POST", body, headers }));
    return { status: res.status, text: await res.text(), headers: res.headers };
  };
  const calls = watchFetch(t);
  const answers = [await post(EVENT), await post("{}"), await post(EVENT, {}), await post("x".repeat(65_537))];
  assert.deepEqual(calls, ["https://api.resend.com/emails"], "one email, for the one good request");
  t.mock.restoreAll();
  t.mock.method(console, "error", () => {});
  watchFetch(t, 503);
  answers.push(await post(EVENT));
  const secret = process.env.SEND_EMAIL_HOOK_SECRET;
  process.env.SEND_EMAIL_HOOK_SECRET = "YOUR_SEND_EMAIL_HOOK_SECRET";
  try {
    answers.push(await post(EVENT));
  } finally {
    process.env.SEND_EMAIL_HOOK_SECRET = secret;
  }

  assert.deepEqual(
    answers.map(({ status, text }) => [status, text]),
    [
      [200, "{}"],
      [400, '{"error":"bad_request"}'],
      [401, '{"error":"bad_signature"}'],
      [413, '{"error":"too_large"}'],
      [500, '{"error":"not_sent"}'],
      [503, '{"error":"not_configured"}'],
    ],
  );
  for (const { headers } of answers) {
    // Supabase refuses a 200 that isn't application/json, and tries again at once if there's a retry-after.
    assert.match(headers.get("content-type") ?? "", /^application\/json(?:;|$)/);
    assert.equal(headers.get("cache-control"), "no-store");
    assert.equal(headers.get("retry-after"), null);
    assert.equal(headers.get("set-cookie"), null);
  }
});

test("the proxy passes it on unchanged: no redirect, sign-in, cookie, limit or call to anyone", async (t) => {
  const calls = watchFetch(t);
  // The proxy does see this path, so what it does with it matters.
  assert.equal(config.matcher.length, 1);
  assert.match(PATH, new RegExp(`^${config.matcher[0]}$`));

  const others: Record<string, string>[] = [
    {},
    { "user-agent": "Go-http-client/2.0", "accept-encoding": "identity" },
    // Another site's page can't do more or less than anyone else: only the signature counts.
    { origin: "https://example.org", referer: "https://example.org/", "sec-fetch-site": "cross-site", cookie: "other=1" },
  ];
  for (const other of others) {
    for (let i = 0; i < 50; i += 1) {
      const headers = { ...signedHeaders(EVENT), ...other };
      const request = new NextRequest(URL_, { method: "POST", body: EVENT, headers });
      const res = await proxy(request);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("x-middleware-next"), "1", "it goes on to the route");
      for (const name of ["location", "x-middleware-rewrite", "x-middleware-redirect", "set-cookie", "retry-after", "content-security-policy"]) {
        assert.equal(res.headers.get(name), null, name);
      }
      // What the route gets: the same headers, with none added or taken away.
      const passed = (res.headers.get("x-middleware-override-headers") ?? "").split(",").sort();
      assert.deepEqual(passed, [...new Headers(headers).keys()].sort());
      for (const [name, value] of new Headers(headers)) assert.equal(res.headers.get(`x-middleware-request-${name}`), value, name);
      assert.equal(request.bodyUsed, false, "the body is left for the route to read");
    }
  }
  assert.deepEqual(calls, [], "no sign-in server, no database");
});

test("the route is only its answer: no other import, log or limit of its own", () => {
  const source = readFileSync(new URL("route.ts", import.meta.url), "utf8");
  assert.deepEqual(source.match(/^import .*$/gm), [
    'import { NextResponse } from "next/server";',
    'import { answerSendEmailHook } from "@/lib/auth/send-email-hook";',
  ]);
  assert.doesNotMatch(source, /console\.|req\.|throw /);
});
