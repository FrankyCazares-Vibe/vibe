/**
 * The words and the word map of the club hand-over (handover.ts). The routes
 * are covered in src/app/api/orgs/[slug]/handover/route.test.ts.
 *
 * Run with:
 *   node --test src/lib/orgs/handover.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("handover.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve: (specifier, context, next) =>
    specifier.startsWith("@/") ? next(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context) : next(specifier, context),
});
const specifier = "./handover.ts";
const h = (await import(specifier)) as typeof import("./handover");

test("the line for leaving and for deleting an account is the one in the contract", () => {
  assert.equal(h.HAND_CLUB_LINE, "Hand it to one of its officers first, in Club settings.");
});

test("each refusal has its own words, and none says org, attendees or Publish", () => {
  const words = (code: string) => h.HANDOVER_REFUSALS[code as import("./handover").HandoverCode].words;
  assert.equal(words("handover_gone"), "This was called off or already answered.");
  assert.equal(words("handover_expired"), "This ran out. Ask the owner to send it again.");
  assert.equal(words("club_hidden"), "This club is hidden, so it can't change hands right now.");
  assert.equal(words("restricted"), "This can't be done right now. Email help@connectvibe.app.");
  for (const { words: line } of Object.values(h.HANDOVER_REFUSALS)) assert.doesNotMatch(line, /\borgs?\b|organization|attendees|publish/i);
});

test("only accepted and already mean yes; a word we don't know is a failure", () => {
  assert.equal(h.acceptRefusal("accepted"), null);
  assert.equal(h.acceptRefusal("already"), null);
  assert.equal(h.acceptRefusal("gone"), "handover_gone");
  for (const word of [null, "", "yes", "constructor", {}, []]) assert.equal(h.acceptRefusal(word), "failed");
});
