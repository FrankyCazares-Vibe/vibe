/**
 * One email to Resend with a real time limit (resend-fetch.ts): where it may
 * go, what it sends, and each way it can end. The requests are real ones, to
 * a stand-in on this computer. Nothing here can reach Resend.
 *
 * Run with:
 *   node --test src/lib/email/resend-fetch.test.ts
 */

import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import * as nodeModule from "node:module";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";

// resend-fetch.ts imports the sign-in ID guard without an extension, as Next
// and tsc expect: a failed relative specifier is tried again with ".ts".
type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("resend-fetch.test.ts needs Node >= 22.15 (module.registerHooks)");
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

// A variable, so TypeScript doesn't mind the ".ts" that Node needs.
const specifier = "./resend-fetch.ts";
const { postToResend, resendBaseUrl, resendBody } = (await import(specifier)) as typeof import("./resend-fetch");

const REAL = "https://api.resend.com";

test("on Vercel it's always Resend's own address", () => {
  for (const vercel of [{ VERCEL: "1" }, { VERCEL_ENV: "production" }, { VERCEL_ENV: "preview", VERCEL: "1" }]) {
    assert.equal(resendBaseUrl(vercel), REAL);
    for (const url of ["http://127.0.0.1:4000", "https://example.com", "nonsense"]) {
      assert.equal(resendBaseUrl({ ...vercel, RESEND_BASE_URL: url }), REAL);
    }
  }
});

test("anywhere else, RESEND_BASE_URL can only be a stand-in on this computer", () => {
  assert.equal(resendBaseUrl({}), REAL);
  assert.equal(resendBaseUrl({ RESEND_BASE_URL: "  " }), REAL);
  assert.equal(resendBaseUrl({ RESEND_BASE_URL: " http://127.0.0.1:4000 " }), "http://127.0.0.1:4000");
  for (const url of [
    "https://example.com", "http://example.com:4000", "https://127.0.0.1:4000", "http://127.0.0.1", "http://127.0.0.1:4000/",
    "http://127.0.0.1:4000/path", "http://127.0.0.1:4000@example.com", "http://127.0.0.1:4000.example.com", "http://127.0.0.1.example.com:4000",
    "http://user@127.0.0.1:4000", "http://localhost:4000", "http://0.0.0.0:4000", "http://127.0.0.1:4000?x", "//127.0.0.1:4000",
  ]) {
    // Null means nothing is sent, so a typo in a test can't send real email.
    assert.equal(resendBaseUrl({ RESEND_BASE_URL: url }), null, url);
  }
});

const EMAIL = {
  from: "Vibe <hello@example.com>",
  to: "name@example.com",
  subject: "Subject",
  html: "<p>HTML</p>",
  text: "Text",
};
const PICTURE = { content: "AAAA", filename: "vibe.png", contentType: "image/png", contentId: "vibe-code-header" };

test("the same email always gives the same body, in the API's own names, and nothing else goes in", () => {
  const body = resendBody({ ...EMAIL, attachments: [PICTURE] });
  // Another order, and fields it doesn't know.
  const { from, ...others } = EMAIL;
  const extra = { attachments: [{ ...PICTURE, path: "https://example.com/x" }], extra: "planted", bcc: "planted", ...others, from };
  assert.equal(resendBody(extra), body);
  assert.deepEqual(JSON.parse(body), {
    attachments: [{ content: "AAAA", filename: "vibe.png", content_type: "image/png", content_id: "vibe-code-header" }],
    from: EMAIL.from,
    html: EMAIL.html,
    subject: EMAIL.subject,
    text: EMAIL.text,
    to: ["name@example.com"],
  });
  assert.ok(!("attachments" in JSON.parse(resendBody(EMAIL))), "no attachment unless there is one");
});

type Seen = { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string; closed: Promise<number> };

/** A stand-in for Resend on a free port of this computer. */
async function standIn(t: TestContext, answer: (req: http.IncomingMessage, res: http.ServerResponse) => void) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const closed = once(req.socket, "close").then(() => performance.now());
    let body = "";
    req.on("data", (piece) => (body += piece));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body, closed });
      answer(req, res);
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { seen, server, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const post = (baseUrl: string, signal = AbortSignal.timeout(5000)) =>
  postToResend({ baseUrl, apiKey: "re_made_up", idempotencyKey: "key-1", body: resendBody(EMAIL), signal });

test("it makes one request, with the key and the body as they are", async (t) => {
  const { seen, baseUrl } = await standIn(t, (_req, res) => res.end('{"id":"made-up"}'));
  assert.equal(await post(baseUrl), "accepted");
  assert.equal(seen.length, 1);
  assert.deepEqual([seen[0].method, seen[0].url, seen[0].body], ["POST", "/emails", resendBody(EMAIL)]);
  assert.equal(seen[0].headers.authorization, "Bearer re_made_up");
  assert.equal(seen[0].headers["content-type"], "application/json");
  assert.equal(seen[0].headers["idempotency-key"], "key-1");
});

test("only a 2xx answer counts, whatever a different answer says", async (t) => {
  let status = 200;
  const { seen, baseUrl } = await standIn(t, (_req, res) => {
    res.writeHead(status, { "retry-after": "1" });
    res.end('{"id":"made-up"}');
  });
  for (status of [200, 201, 202]) assert.equal(await post(baseUrl), "accepted", String(status));
  for (status of [400, 401, 403, 409, 422, 429, 500, 502, 503]) assert.equal(await post(baseUrl), "refused", String(status));
  assert.equal(seen.length, 12, "one request each: an answer is never tried again");
});

test("a 2xx answer without the email's id isn't Resend's yes", async (t) => {
  let status = 200;
  let reply = "";
  const { seen, baseUrl } = await standIn(t, (_req, res) => {
    res.writeHead(status);
    res.end(reply);
  });
  const notYes = [
    "", " ", "not JSON", "<html><body>Down for maintenance</body></html>", '{"id":', "{}", "[]", "null", "7", '"made-up"', '["id"]',
    '{"id":""}', '{"id":null}', '{"id":7}', '{"id":["made-up"]}', '{"data":{"id":"made-up"}}', '{"statusCode":500,"name":"application_error","message":"no"}',
  ];
  for (reply of notYes) for (status of [200, 201, 202]) assert.equal(await post(baseUrl), "unreachable", `${status} ${reply}`);
  status = 204;
  reply = "";
  assert.equal(await post(baseUrl), "unreachable", "204 can't have a body");
  assert.equal(seen.length, notYes.length * 3 + 1, "one request each: an answer is never tried again");
  status = 200;
  reply = '{"id":"made-up","more":true}';
  assert.equal(await post(baseUrl), "accepted", "extra parts are fine");
});

test("it never follows a redirect, which would take the API key and the code with it", async (t) => {
  const other = await standIn(t, (_req, res) => res.end("{}"));
  let status = 307;
  const { seen, baseUrl } = await standIn(t, (_req, res) => {
    res.writeHead(status, { location: `${other.baseUrl}/emails` });
    res.end();
  });
  for (status of [301, 302, 303, 307, 308]) assert.equal(await post(baseUrl), "unreachable", String(status));
  // Each one counts as a failed connection, so it asks the same address twice.
  assert.equal(seen.length, 10);
  assert.equal(other.seen.length, 0);
});

test("a dropped connection is tried once more: same key, same body, and only one email", async (t) => {
  // Keeps Resend's rule: an email it already has isn't sent again.
  for (const dropped of ["before Resend has the email", "after Resend has the email"]) {
    let sent = 0;
    const taken = new Set<string>();
    const { seen, baseUrl } = await standIn(t, (req, res) => {
      const key = String(req.headers["idempotency-key"]);
      const first = seen.length === 1;
      if (!(first && dropped.startsWith("before")) && !taken.has(key)) {
        taken.add(key);
        sent += 1;
      }
      if (first) req.socket.destroy();
      else res.end('{"id":"made-up"}');
    });
    assert.equal(await post(baseUrl), "accepted", dropped);
    assert.equal(sent, 1, dropped);
    assert.equal(seen.length, 2, dropped);
    const { method, url, body } = seen[0];
    assert.deepEqual([seen[1].method, seen[1].url, seen[1].body], [method, url, body]);
    for (const name of ["idempotency-key", "authorization", "content-type"]) assert.equal(seen[1].headers[name], seen[0].headers[name], name);
  }
});

test("a kept-open connection that died while it was idle doesn't lose the next email", async (t) => {
  const connections = new Set<unknown>();
  let died = 0;
  let forget = false;
  const { seen, baseUrl } = await standIn(t, (req, res) => {
    // The first email's connection is gone as soon as it's used again.
    if (forget && connections.has(req.socket)) {
      died += 1;
      req.socket.resetAndDestroy();
      return;
    }
    connections.add(req.socket);
    res.end('{"id":"made-up"}');
  });
  assert.equal(await post(baseUrl), "accepted");
  await new Promise((resolve) => setTimeout(resolve, 50)); // long enough for fetch to keep the connection
  forget = true;
  assert.equal(await post(baseUrl), "accepted");
  assert.deepEqual([seen.length, connections.size, died], [3, 2, 1], "it was reused, it failed, and a new one worked");
});

test("the second try gets the same answers, and no third", async (t) => {
  let status = 422;
  const { seen, baseUrl } = await standIn(t, (req, res) => {
    if (seen.length % 2 === 1) return void req.socket.destroy();
    res.writeHead(status);
    res.end("{}");
  });
  // 409 is Resend still taking the first one.
  for (status of [409, 422, 500]) assert.equal(await post(baseUrl), "refused", String(status));
  status = 200;
  assert.equal(await post(baseUrl), "unreachable", "a 200 with no id");
  assert.equal(seen.length, 8);
});

test("both tries share one time limit", async (t) => {
  const { seen, baseUrl } = await standIn(t, (req) => {
    if (seen.length === 1) setTimeout(() => req.socket.destroy(), 400); // and the second never gets an answer
  });
  const started = performance.now();
  assert.equal(await post(baseUrl, AbortSignal.timeout(500)), "timeout");
  const took = performance.now() - started;
  assert.ok(took >= 490 && took < 850, `${Math.round(took)} ms: a new limit for the second try would be about 900`);
  assert.equal(seen.length, 2);
});

test("no connection, or one that drops twice, is told apart from running out of time", async (t) => {
  const { seen, server, baseUrl } = await standIn(t, (req) => req.socket.destroy());
  assert.equal(await post(baseUrl), "unreachable", "dropped");
  assert.equal(seen.length, 2, "two tries, and no more");
  server.closeAllConnections();
  server.close();
  await once(server, "close");
  assert.equal(await post(baseUrl), "unreachable", "nobody there");
});

test("when time runs out, the request itself is ended", async (t) => {
  const { seen, baseUrl } = await standIn(t, () => {}); // reads it all, never answers
  const started = performance.now();
  assert.equal(await post(baseUrl, AbortSignal.timeout(150)), "timeout");
  assert.ok(performance.now() - started < 1500);
  assert.equal(seen.length, 1);
  assert.ok((await seen[0].closed) - started < 1500, "the stand-in saw its connection close");

  // Time already up: nothing is sent at all.
  assert.equal(await post(baseUrl, AbortSignal.abort()), "timeout");
  assert.equal(seen.length, 1);
});

test("a yes whose last bytes never come is still a yes, and doesn't wait past the limit", async (t) => {
  let cut = false;
  const { seen, baseUrl } = await standIn(t, (req, res) => {
    res.writeHead(200, { "content-length": "60" });
    res.write('{"id":');
    if (cut) setTimeout(() => req.socket.destroy(), 20);
  });
  for (cut of [false, true]) {
    const started = performance.now();
    assert.equal(await post(baseUrl, AbortSignal.timeout(150)), "accepted", cut ? "cut off" : "never finished");
    assert.ok(performance.now() - started < 1500);
  }
  assert.equal(seen.length, 2, "one request each");
});

test("nothing is logged, whatever happens", async (t) => {
  const lines: unknown[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) t.mock.method(console, level, (...args: unknown[]) => lines.push(args));
  const { baseUrl } = await standIn(t, (req, res) => {
    res.writeHead(422);
    res.end(`{"message":"refused for ${EMAIL.to}"}`);
  });
  await post(baseUrl);
  await post("http://127.0.0.1:1");
  await post("not a web address");
  await post(baseUrl, AbortSignal.abort());
  assert.deepEqual(lines, []);
});
