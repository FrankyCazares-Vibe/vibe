/**
 * The page after a sign-in, club-link part: an account whose sign-up came
 * through a club link and walked away from its question ("Set up <club>?" or
 * "Join <club>?") lands on that question after each sign-in, until it
 * answers. Only when it has finished setting up and no page was asked for;
 * only the one path is taken from the answer; any failure, the usual page.
 * Run against stand-ins for fetch and the Supabase client.
 *
 * Run with:
 *   node --test src/lib/auth/post-login.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("post-login.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const postLoginPath = "./post-login.ts";
const { CLUB_LINK_QUESTION_PATH, getPostLoginDestination } = (await import(postLoginPath)) as typeof import("./post-login");

type Answer = { status?: number; body?: unknown; throws?: boolean };

/** fetch for the two reads, from a table of answers; every URL asked is noted. */
function stubFetch(answers: Record<string, Answer>): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    const a = answers[url];
    if (!a || a.throws) throw new TypeError("offline");
    const status = a.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => a.body } as Response;
  }) as typeof fetch;
  return asked;
}

const signedIn = { auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } } as never;
const STATE = "/api/me/onboarding-state";
const WAITING = "/api/club-links/waiting";
const done = { status: 200, body: { ok: true, school_verified: false, open_access: true, otto_complete: true } };

test("the question page is the welcome page the club-link code uses", () => {
  assert.equal(CLUB_LINK_QUESTION_PATH, "/c/welcome");
  const redeem = readFileSync(new URL("../club-links/redeem.ts", import.meta.url), "utf8");
  assert.match(redeem, /export const CLUB_LINK_WELCOME_PATH = "\/c\/welcome";/);
});

test("a question still open: the sign-in lands on it", async () => {
  const asked = stubFetch({ [STATE]: done, [WAITING]: { body: { ok: true, next: "/c/welcome" } } });
  assert.equal(await getPostLoginDestination(signedIn, null), "/c/welcome");
  assert.deepEqual(asked, [STATE, WAITING]);
});

test("nothing waiting, or the club-link read fails: the usual page", async () => {
  for (const waiting of [
    { body: { ok: true, next: null } },
    { status: 401, body: { ok: false } },
    { status: 500, body: { ok: false, next: "/c/welcome" } },
    { throws: true },
    { body: "not json at all" },
  ] as Answer[]) {
    stubFetch({ [STATE]: done, [WAITING]: waiting });
    assert.equal(await getPostLoginDestination(signedIn, null), "/profile", JSON.stringify(waiting));
  }
});

test("only the question page is taken from the answer", async () => {
  for (const next of ["/orgs/chess", "https://example.test/c/welcome", "//example.test", "/c/welcome?x=1"]) {
    stubFetch({ [STATE]: done, [WAITING]: { body: { ok: true, next } } });
    assert.equal(await getPostLoginDestination(signedIn, null), "/profile", next);
  }
});

test("a page asked for, or setting up not finished: the club-link read isn't asked", async () => {
  let asked = stubFetch({ [STATE]: done, [WAITING]: { body: { ok: true, next: "/c/welcome" } } });
  assert.equal(await getPostLoginDestination(signedIn, "/messages"), "/messages");
  assert.deepEqual(asked, []);

  asked = stubFetch({
    [STATE]: { body: { ok: true, school_verified: false, open_access: true, otto_complete: false } },
    [WAITING]: { body: { ok: true, next: "/c/welcome" } },
  });
  assert.equal(await getPostLoginDestination(signedIn, null), "/onboarding", "onboarding's end asks the question itself");
  assert.deepEqual(asked, [STATE]);
});
