/**
 * Tests for handing the club over in Club settings (handover-view.ts and the
 * picks in member-rules.ts): the words SPEC.md part B fixes, what the route's
 * answer means, what the owner's row says at each step, and which refusals
 * read the screen again.
 *
 * Run with:
 *   node --test src/components/orgs/tools/handover-view.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

const viewSpec = "./handover-view.ts";
const V = (await import(viewSpec)) as typeof import("./handover-view");
const rulesSpec = "./member-rules.ts";
const rules = (await import(rulesSpec)) as typeof import("./member-rules");
const C = V.HANDOVER_COPY;

const person = { id: "u-officer", name: "Sample Officer", handle: "sample_officer" };
const offer = { id: "o-1", side: "owner", person, expires_at: "2026-12-21T17:00:00.000Z" } as const;

test("the words, as the contract has them", () => {
  const vars = { club: "Chess Club", name: "Sample Officer", owner: "Sample Owner" };
  const say = (t: string) => V.handoverText(t, vars);
  assert.equal(C.title, "Hand the club to someone else");
  assert.equal(C.body, "Pick one of your officers. If they say yes, they become the owner and you become an officer. You can leave after that.");
  assert.equal(C.noOfficers, "Only an officer can take over. Make someone an officer first.");
  assert.equal(say(C.sheetTitle), "Who should run Chess Club?");
  assert.equal(say(C.askTitle), "Ask Sample Officer to take over Chess Club?");
  assert.equal(
    C.askNote,
    "If they say yes, only they can add officers, hand the club on or delete it. You can call it off any time before that.",
  );
  assert.equal(say(C.ask), "Ask Sample Officer");
  assert.equal(say(C.waitingTitle), "Waiting for Sample Officer");
  assert.equal(C.calledOff, "Called off. You're still the owner.");
  assert.equal(say(C.offerTitle), "Take over Chess Club?");
  assert.equal(
    say(C.offerBody),
    "Sample Owner asked you to be the owner. You'd be the one who adds officers, hands the club on or deletes it. Sample Owner becomes an officer.",
  );
  assert.equal(say(C.acceptTitle), "Become the owner of Chess Club?");
  assert.equal(say(C.accepted), "You're the owner of Chess Club now.");
});

test("no word that never goes on screen, in any line", () => {
  for (const [key, line] of Object.entries(C)) {
    assert.doesNotMatch(line, /\borgs?\b|organi[sz]ation|\bcreate\b|\bpublish\b|attendees|\badmins?\b/i, `${key}: ${line}`);
  }
});

test("names go in as they are, even one that looks like a blank to fill", () => {
  assert.equal(V.handoverText(C.askTitle, { name: "Sample", club: "{name}" }), "Ask Sample to take over {name}?");
  assert.equal(V.handoverText("{day}", {}), "{day}");
});

test("a person is their name, else @handle, else the sentence's own word", () => {
  assert.equal(V.handoverName(person, "x"), "Sample Officer");
  assert.equal(V.handoverName({ name: " ", handle: "@sample" }, "x"), "@sample");
  assert.equal(V.handoverName({ name: null, handle: null }, "The owner"), "The owner");
  assert.equal(V.handoverName(null, "The owner"), "The owner");
});

test("the last day is the campus's, with its date (a week away is the same weekday)", () => {
  assert.equal(V.waitingLine("2026-12-21T17:00:00Z"), "You're still the owner. This ends Monday, December 21 if they don't answer.");
  // 03:00 UTC is still the evening before on campus.
  assert.equal(V.handoverDay("2026-12-22T03:00:00Z"), "Monday, December 21");
  assert.equal(V.waitingLine("soon"), "You're still the owner.");
});

test("the route's answer: an offer, none, not available yet, and junk is never 'no offer'", () => {
  assert.deepEqual(V.readHandover({ ok: true, available: true, handover: offer }), { available: true, handover: offer });
  assert.deepEqual(V.readHandover({ ok: true, available: true, handover: null }), { available: true, handover: null });
  assert.deepEqual(V.readHandover({ ok: true, available: false, handover: null }), { available: false, handover: null });
  for (const junk of [null, "x", [], {}, { ok: true }, { handover: {} }, { handover: { ...offer, side: "member" } }, { handover: { ...offer, person: null } }]) {
    assert.equal(V.readHandover(junk), null, JSON.stringify(junk));
  }
  // A name the server couldn't read leaves the card and its buttons.
  const nameless = V.readHandover({ available: true, handover: { ...offer, person: { id: "u-officer", name: null, handle: null } } });
  assert.equal(nameless?.handover?.person.name, null);
});

test("each side sees only its own card, also between a yes and the page's next read", () => {
  const owners = { available: true, handover: offer };
  const officers = { available: true, handover: { ...offer, side: "officer" as const } };
  assert.equal(V.offerFor("owner", owners), offer);
  assert.equal(V.offerFor("admin", owners), null);
  assert.equal(V.offerFor("admin", officers)?.id, "o-1");
  assert.equal(V.offerFor("owner", officers), null);
  assert.equal(V.offerFor("admin", { ...officers, available: false }), null);
  assert.equal(V.offerFor("admin", null), null);
});

test("the owner's row, step by step", () => {
  const none = { available: true, handover: null };
  const at = (a: Partial<Parameters<typeof V.ownerStep>[0]>) =>
    V.ownerStep({ state: none, failed: false, hidden: false, officers: 2, ...a });
  assert.equal(at({ state: null }), "loading");
  assert.equal(at({ state: null, failed: true }), "failed");
  // Before the migration the old line stays, whatever else is known.
  assert.equal(at({ state: { available: false, handover: null }, hidden: true, officers: null }), "help");
  assert.equal(at({ state: { available: true, handover: offer }, officers: null }), "waiting");
  // Calling off still works on a hidden club; asking doesn't.
  assert.equal(at({ state: { available: true, handover: offer }, hidden: true }), "waiting");
  assert.equal(at({ hidden: true }), "hidden");
  assert.equal(at({ officers: null }), "loading");
  assert.equal(at({ officers: 0 }), "no_officers");
  assert.equal(at({}), "pick");
  // An unread list is not an empty one: the sheet says it didn't load.
  assert.equal(at({ officers: "failed" }), "pick");
  // A re-read that failed keeps what is on screen.
  assert.equal(at({ state: { available: true, handover: offer }, failed: true }), "waiting");
});

test("refusals: their own words, and what is out of date is read again", () => {
  const r = V.handoverRefusal;
  assert.deepEqual(r(409, "handover_gone", "x"), { line: "This was called off or already answered.", then: "reload" });
  assert.deepEqual(r(409, "handover_expired", "x"), { line: "This ran out. Ask the owner to send it again.", then: "reload" });
  assert.deepEqual(r(403, "club_hidden", "x"), { line: "This club is hidden, so it can't change hands right now.", then: "reload" });
  assert.deepEqual(r(403, "restricted", "x"), { line: "This can't be done right now. Email help@connectvibe.app.", then: "keep" });
  assert.equal(r(409, "handover_pending", "x").then, "reload");
  assert.equal(r(409, "not_officer", "x").line, C.noOfficers);
  assert.deepEqual(r(403, "owner_only", "x"), { line: "Only the owner can hand the club on.", then: "reload" });
  // A dropped line, a server that failed, a deadlock: the tap's own line, nothing moves.
  assert.deepEqual(r(503, "try_again", "Couldn't ask them. Try again."), { line: "Couldn't ask them. Try again.", then: "keep" });
  assert.equal(r(0, null, "x").then, "keep");
  assert.equal(r(429, null, "x").line, C.busy);
  assert.equal(r(404, "not_found", "That's no longer available.").then, "reload");
});

test("only officers can be asked, and only with a confirmed school email", () => {
  const row = (user_id: string, role: string, school_verified = true) => ({ user_id, role, school_verified });
  const rows = [row("u-owner", "owner"), row("u-a", "admin"), row("u-b", "admin", false), row("u-m", "member")];
  const ids = (viewer: Parameters<typeof rules.handoverOfficers>[0]) => rules.handoverOfficers(viewer, rows).map((m) => m.user_id);
  assert.deepEqual(ids({ role: "owner", selfId: "u-owner" }), ["u-a", "u-b"]);
  assert.deepEqual(ids({ role: "admin", selfId: "u-a" }), []);
  assert.equal(rules.mayBeAsked(rows[1]), true);
  assert.equal(rules.mayBeAsked(rows[2]), false);
});

test("the screen: the officer's question first, the owner's row in the Owner group, no words of its own", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
  const settings = read("./SettingsScreen.tsx");
  assert.ok(settings.indexOf("<HandoverOffer") < settings.indexOf("<YourPage club"), "the question is at the top");
  assert.match(settings, /<Group label="Owner">\s*<HandoverRow /);
  const block = read("./HandoverBlock.tsx");
  // A yes: the menus' cache goes and the page is read again, on the phone and in the panel.
  assert.match(block, /markClubsYouRunStale\(\);\s*router\.refresh\(\);/);
  assert.match(read("../../../app/orgs/[handle]/club-page/ClubToolsPanelScreens.tsx"), /onOpenOfficers=\{\(\) => host\.onOpen\(\{ screen: "officers" \}\)\}/);
});
