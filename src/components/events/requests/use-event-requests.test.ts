/**
 * Tests for the officers' Requests screens' pure rules (By request events,
 * Dec 11, 2026; design 4.3 and 4.4):
 *
 *  1. applyAnswer: Approve takes a person off both lists, Decline moves them
 *     from Waiting to Not approved (oldest ask first), an unknown id changes
 *     nothing;
 *  2. answerRefusalThen: a 404 or 409 reads the list again, anything else
 *     keeps the rows;
 *  3. requestPersonSub: "Major · Year N", a class year said as it is;
 *  4. eventsWithWaitingAsks: only events with someone waiting, soonest first;
 *  5. requestsWaiting (Club tools' "Requests" count): join + asks, a null
 *     stays null, a caller without the asks count shows join only;
 *  6. the screens' words come from REQUEST_COPY, with no banned word.
 *  7. "Nobody's waiting." shows when nobody is waiting, above "Show not
 *     approved" too.
 *
 * Run with:
 *   node --test src/components/events/requests/use-event-requests.test.ts
 *
 * The hook file's client helpers (the request, the toast, LoadFailed) are
 * small stand-ins; only its pure functions are called here.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

type NextResolve = (specifier: string, context?: unknown) => { url: string };
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("use-event-requests.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "@/lib/feedback/request": stub("export async function vibeRequest() { return { ok: false }; }"),
  "@/lib/feedback/toast": stub("export function toast() {}"),
  "@/components/feedback/LoadFailed": stub("export function asLoadFailure(_r, line) { return { message: line }; }"),
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const found = STUBS[specifier];
    if (found) return { url: found, shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const url = new URL(`${specifier.slice(2)}.ts`, SRC_ROOT);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const hookPath = "./use-event-requests.ts";
const view = (await import(hookPath)) as typeof import("./use-event-requests");
const typesPath = "../../orgs/tools/types.ts";
const { requestsWaiting } = (await import(typesPath)) as typeof import("../../orgs/tools/types");
const copyPath = "../../../lib/events/request-copy.ts";
const { REQUEST_COPY } = (await import(copyPath)) as typeof import("../../../lib/events/request-copy");

type Person = import("./use-event-requests").EventRequestPerson;

const person = (id: string, askedAt: string, status = "pending"): Person => ({
  user_id: id,
  name: `Person ${id}`,
  handle: `p${id}`,
  avatar_url: null,
  major: null,
  year: null,
  asked_at: askedAt,
  status,
});

const A = person("a", "2026-12-10T15:00:00Z");
const B = person("b", "2026-12-10T16:00:00Z");
const C = person("c", "2026-12-10T17:00:00Z");
const OLD_NO = person("x", "2026-12-09T12:00:00Z", "declined");

test("Approve takes the person off Waiting and Not approved", () => {
  const next = view.applyAnswer({ waiting: [A, B], declined: [OLD_NO] }, "a", "approve");
  assert.deepEqual(next.waiting.map((r) => r.user_id), ["b"]);
  assert.deepEqual(next.declined.map((r) => r.user_id), ["x"]);
  // Approving someone from Not approved takes them off it.
  const fromDeclined = view.applyAnswer({ waiting: [A], declined: [OLD_NO] }, "x", "approve");
  assert.deepEqual(fromDeclined.waiting.map((r) => r.user_id), ["a"]);
  assert.deepEqual(fromDeclined.declined, []);
});

test("Decline moves the person to Not approved, oldest ask first", () => {
  const next = view.applyAnswer({ waiting: [A, B, C], declined: [person("y", "2026-12-10T16:30:00Z", "declined")] }, "b", "decline");
  assert.deepEqual(next.waiting.map((r) => r.user_id), ["a", "c"]);
  assert.deepEqual(next.declined.map((r) => r.user_id), ["b", "y"]);
  assert.equal(next.declined[0].status, "declined");
});

test("an answer for someone not on the lists changes nothing", () => {
  const lists = { waiting: [A], declined: [OLD_NO] };
  assert.deepEqual(view.applyAnswer(lists, "nobody", "decline"), lists);
  assert.deepEqual(view.applyAnswer(lists, "nobody", "approve"), lists);
  // Declining someone already not approved doesn't copy them.
  assert.deepEqual(view.applyAnswer(lists, "x", "decline").declined.map((r) => r.user_id), []);
});

test("a 404 or 409 refusal reads the list again; others keep the rows", () => {
  assert.equal(view.answerRefusalThen(404), "reload");
  assert.equal(view.answerRefusalThen(409), "reload");
  for (const status of [0, 400, 401, 403, 429, 500]) assert.equal(view.answerRefusalThen(status), "keep");
});

test("the line under a name: major, then the year", () => {
  assert.equal(view.requestPersonSub({ major: "Biology", year: 2 }), "Biology · Year 2");
  assert.equal(view.requestPersonSub({ major: "Biology", year: 2028 }), "Biology · 2028");
  assert.equal(view.requestPersonSub({ major: "  ", year: 1 }), "Year 1");
  assert.equal(view.requestPersonSub({ major: null, year: null }), "");
  assert.equal(view.requestPersonSub({ major: null, year: 0 }), "");
  // The route sends the year as text.
  assert.equal(view.requestPersonSub({ major: "Biology", year: "2" }), "Biology · Year 2");
  assert.equal(view.requestPersonSub({ major: null, year: "2027" }), "2027");
  assert.equal(view.requestPersonSub({ major: null, year: "" }), "");
  assert.equal(view.requestPersonSub({ major: null, year: "Senior" }), "");
});

test("the tools page lists only events with someone waiting, soonest first", () => {
  const events = [
    { id: "late", title: "Late", starts_at: "2026-12-20T23:00:00Z", pending_requests: 2 },
    { id: "none", title: "None", starts_at: "2026-12-12T23:00:00Z", pending_requests: 0 },
    { id: "member", title: "Not an officer row", starts_at: "2026-12-12T23:00:00Z" },
    { id: "soon", title: "Soon", starts_at: "2026-12-13T23:00:00Z", pending_requests: 1 },
    { id: "nulled", title: "Null", starts_at: "2026-12-13T23:00:00Z", pending_requests: null },
  ];
  assert.deepEqual(view.eventsWithWaitingAsks(events).map((e) => e.id), ["soon", "late"]);
  assert.deepEqual(view.eventsWithWaitingAsks([]), []);
});

test("Club tools' Requests count adds the asks to the join requests", () => {
  assert.equal(requestsWaiting(2, 3), 5);
  assert.equal(requestsWaiting(0, 0), 0);
  // A failed read is never half a number, nor a zero.
  assert.equal(requestsWaiting(null, 3), null);
  assert.equal(requestsWaiting(2, null), null);
  // A caller that doesn't read the asks yet: join only.
  assert.equal(requestsWaiting(4, undefined), 4);
  assert.equal(requestsWaiting(-1, 2), null);
});

test("the screens' words come from REQUEST_COPY and use no banned word", () => {
  const banned = /\b(orgs?|organizations?|create|publish|attendees|verified org)\b/i;
  const words = [
    REQUEST_COPY.sheetTitle,
    REQUEST_COPY.onlyOfficers,
    REQUEST_COPY.waiting,
    REQUEST_COPY.notApproved,
    REQUEST_COPY.showNotApproved(2),
    REQUEST_COPY.approve,
    REQUEST_COPY.decline,
    REQUEST_COPY.empty,
    REQUEST_COPY.approvedToast("Sam"),
    REQUEST_COPY.declinedToast,
    REQUEST_COPY.loadFailed,
    REQUEST_COPY.answerFailed,
    REQUEST_COPY.toolsSub,
    REQUEST_COPY.toolsJoinGroup,
    REQUEST_COPY.toolsAskGroup,
    REQUEST_COPY.menuItem,
    REQUEST_COPY.pastTermSub("Aug 1"),
    REQUEST_COPY.deletedChip,
    REQUEST_COPY.latest200,
  ];
  for (const w of words) assert.doesNotMatch(w, banned, w);
  // The screens draw no words of their own: every string they show is a key.
  const dir = fileURLToPath(new URL("./", import.meta.url));
  for (const file of ["EventRequestsList.tsx", "EventRequestsSheet.tsx"]) {
    const src = readFileSync(`${dir}${file}`, "utf8");
    assert.ok(src.includes("REQUEST_COPY."), `${file} reads REQUEST_COPY`);
    // Words typed straight between a tag and its closing tag ("<p>Requests.</p>").
    assert.doesNotMatch(src, /[^=]>\s*[A-Z][A-Za-z'.,]*(?: [A-Za-z'.,]+)*\s*<\//, `${file} has a hard-coded word between tags`);
  }
});

test("nobody waiting says so, also above \"Show not approved\" after everyone is answered", () => {
  // "Nobody has asked yet." was wrong once an officer had answered everyone.
  assert.equal(REQUEST_COPY.empty, "Nobody's waiting.");
  const src = readFileSync(fileURLToPath(new URL("./EventRequestsList.tsx", import.meta.url)), "utf8");
  // Once when both lists are empty, once in place of Waiting when some were declined.
  assert.equal(src.split("REQUEST_COPY.empty").length - 1, 2);
  const line = src.indexOf("{REQUEST_COPY.empty}</p>");
  const button = src.indexOf("REQUEST_COPY.showNotApproved(");
  assert.ok(line > 0 && line < button, "the line sits above the Show not approved button");
});
