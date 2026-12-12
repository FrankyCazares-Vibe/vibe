/**
 * The unchecked-club line before an RSVP or a check-in (unchecked-club.ts):
 *
 *  - who is asked (the truth table), and the ask-then-send helper;
 *  - PUT /api/events/[id]/rsvp, against fakes: 409 club_unchecked before
 *    anything is written, through on a yes, never for someone in the club,
 *    someone changing their RSVP, or a checked club (which costs no read);
 *  - every screen that RSVPs or checks in goes through the helper.
 *
 * The check-in route's half is in checkin-routes.test.ts.
 *
 * Run with:
 *   node --test src/lib/events/unchecked-club.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("unchecked-club.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "@/lib/supabase/server": stub("export async function createSupabaseServerClient() { return globalThis.__uc.cookie; }"),
  "@/lib/supabase/service": stub(
    "export function createSupabaseServiceClient() { return globalThis.__uc.service; }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/legal/require-terms": stub("export async function requireTermsAccepted() { return null; }"),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", format: "module", shortCircuit: true };
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const paths = { mod: "./unchecked-club.ts", checkin: "./event-checkin.ts", rsvp: "../../app/api/events/[id]/rsvp/route.ts" };
const uc = (await import(paths.mod)) as typeof import("./unchecked-club");
const { CHECKIN_ERRORS } = (await import(paths.checkin)) as typeof import("./event-checkin");
const { PUT } = (await import(paths.rsvp)) as typeof import("../../app/api/events/[id]/rsvp/route");

test("the line, in both places it is written", () => {
  assert.equal(uc.UNCHECKED_CLUB_LINE, "Vibe hasn't checked this club. Its officers can see your name.");
  assert.equal(CHECKIN_ERRORS.club_unchecked, uc.UNCHECKED_CLUB_LINE);
  assert.equal(uc.uncheckedClubQuestion("rsvp"), `${uc.UNCHECKED_CLUB_LINE}\n\nRSVP anyway?`);
  assert.equal(uc.uncheckedClubQuestion("checkin"), `${uc.UNCHECKED_CLUB_LINE}\n\nCheck in anyway?`);
});

test("who is asked: someone outside an unchecked club, not there yet, who hasn't said yes", () => {
  const base = { orgId: "org", orgVerified: false, inClub: false, alreadyThere: false, acknowledged: false };
  assert.equal(uc.needsUncheckedClubAsk(base), true);
  assert.equal(uc.needsUncheckedClubAsk({ ...base, orgVerified: true }), false, "a checked club");
  assert.equal(uc.needsUncheckedClubAsk({ ...base, orgVerified: null }), false, "unknown is not unchecked");
  assert.equal(uc.needsUncheckedClubAsk({ ...base, orgId: null }), false, "no club");
  assert.equal(uc.needsUncheckedClubAsk({ ...base, inClub: true }), false, "in the club");
  assert.equal(uc.needsUncheckedClubAsk({ ...base, alreadyThere: true }), false, "already RSVP'd or checked in");
  assert.equal(uc.needsUncheckedClubAsk({ ...base, acknowledged: true }), false, "said yes");
  assert.equal(uc.uncheckedClubAcknowledged({ unchecked_club_ok: true }), true);
  for (const body of [{ unchecked_club_ok: "true" }, { unchecked_club_ok: 1 }, {}, null, "x"]) {
    assert.equal(uc.uncheckedClubAcknowledged(body), false, JSON.stringify(body));
  }
});

type R = { ok: boolean; status?: number; code?: string | null };
const refusal: R = { ok: false, status: 409, code: "club_unchecked" };

test("sendAfterUncheckedClubAsk: asks once, sends again only on a yes", async () => {
  // A checked club: one send, no question.
  let sends: boolean[] = [];
  let asked: string[] = [];
  const ask = (answer: boolean) => (q: string) => {
    asked.push(q);
    return answer;
  };
  let out = await uc.sendAfterUncheckedClubAsk("rsvp", async (ok) => (sends.push(ok), { ok: true } as R), { ask: ask(true) });
  assert.deepEqual([sends, asked, out.cancelled], [[false], [], false]);

  // Unchecked, yes: the question is the line, then one more send with the yes.
  sends = [];
  asked = [];
  out = await uc.sendAfterUncheckedClubAsk("rsvp", async (ok) => (sends.push(ok), ok ? ({ ok: true } as R) : refusal), { ask: ask(true) });
  assert.deepEqual([sends, asked], [[false, true], [uc.uncheckedClubQuestion("rsvp")]]);
  assert.equal(out.cancelled, false);
  if (!out.cancelled) assert.equal(out.result.ok, true);

  // Unchecked, no: nothing more is sent.
  sends = [];
  asked = [];
  out = await uc.sendAfterUncheckedClubAsk("checkin", async (ok) => (sends.push(ok), refusal), { ask: ask(false) });
  assert.deepEqual([sends, asked.length, out], [[false], 1, { asked: true, cancelled: true }]);

  // The screen showed the line itself: the first send carries the yes.
  sends = [];
  out = await uc.sendAfterUncheckedClubAsk("checkin", async (ok) => (sends.push(ok), { ok: true } as R), { acknowledged: true, ask: ask(false) });
  assert.deepEqual(sends, [true]);

  // Another refusal is handed back as it is.
  out = await uc.sendAfterUncheckedClubAsk("rsvp", async () => ({ ok: false, status: 403, code: "campus_visiting" }) as R, { ask: ask(true) });
  assert.equal(!out.cancelled && out.result.code, "campus_visiting");
  assert.deepEqual(uc.withUncheckedClubAck({ status: "going" }, true), { status: "going", unchecked_club_ok: true });
  assert.deepEqual(uc.withUncheckedClubAck({ status: "going" }, false), { status: "going" });
  // No browser: no yes.
  assert.equal(uc.askInBrowser("?"), false);
});

// ── PUT /api/events/[id]/rsvp, against fakes ────────────────────────────────

type Call = [string, ...unknown[]];
type Logged = { table: string; calls: Call[] };
type Answer = { data?: unknown; error?: unknown };
function fakeClient(answer: (table: string, calls: Call[]) => Answer, log: Logged[]) {
  return {
    from(table: string) {
      const calls: Call[] = [];
      log.push({ table, calls });
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "upsert", "delete"]) {
        b[m] = (...args: unknown[]) => {
          calls.push([m, ...args]);
          return b;
        };
      }
      const settle = () => {
        const a = answer(table, calls);
        return { data: a.data ?? null, error: a.error ?? null };
      };
      b.maybeSingle = () =>
        Promise.resolve().then(() => {
          const r = settle();
          const rows = Array.isArray(r.data) ? r.data : r.data ? [r.data] : [];
          return { data: rows[0] ?? null, error: r.error };
        });
      b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(settle).then(ok, bad);
      return b;
    },
  };
}

const EVENT = "eeeeeeee-0000-4000-8000-0000000000c1";
const ORG = "dddddddd-0000-4000-8000-0000000000c1";
const ME = "11111111-0000-4000-8000-0000000000c1";

type World = { verified?: boolean; member?: boolean; rsvp?: boolean; rsvpError?: boolean; partState?: string };
function world(w: World) {
  const service: Logged[] = [];
  const cookie: Logged[] = [];
  const svc = {
    // event_part_state (the database's own rule for who may take part):
    // "ok" unless a case says otherwise.
    rpc: async (fn: string) => ({ data: fn === "event_part_state" ? (w.partState ?? "ok") : null, error: null }),
    ...fakeClient((table) => {
      if (table === "events") return { data: { id: EVENT, org_id: ORG, creator_id: ME, visibility: "everyone" } };
      if (table === "orgs") return { data: { hidden_at: null, campus_id: "iu-bloomington", ...(w.verified === undefined ? {} : { verified: w.verified }) } };
      if (table === "users") return { data: { campus_id: "iu-bloomington" } };
      if (table === "org_members") return { data: w.member ? [{ user_id: ME }] : [] };
      if (table === "rsvps") return w.rsvpError ? { error: { code: "57014" } } : { data: w.rsvp ? [{ status: "going" }] : [] };
      throw new Error(`unexpected service read of ${table}`);
    }, service),
  };
  const ck = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    ...fakeClient((table) => {
      if (table === "rsvps") return { data: null };
      throw new Error(`unexpected cookie read of ${table}`);
    }, cookie),
  };
  (globalThis as unknown as { __uc: unknown }).__uc = { service: svc, cookie: ck };
  return { service, cookie, wrote: () => cookie.some((l) => l.table === "rsvps") };
}
const put = (body: Record<string, unknown>) =>
  PUT(new Request("http://vibe.test/", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ id: EVENT }) });

test("RSVP to an unchecked club's event: the line first, nothing written", async () => {
  const w = world({ verified: false });
  const res = await put({ status: "going" });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { ok: false, error: uc.UNCHECKED_CLUB_LINE, code: "club_unchecked" });
  assert.equal(w.wrote(), false);
});

test("RSVP with the yes goes through, and reads nothing more", async () => {
  const w = world({ verified: false });
  const res = await put({ status: "maybe", unchecked_club_ok: true });
  assert.equal(res.status, 200);
  assert.equal(w.wrote(), true);
  assert.equal(w.service.some((l) => l.table === "rsvps" || l.table === "org_members"), false);
});

test("never asked: someone in the club, someone changing their RSVP, or any checked club", async () => {
  for (const [label, w] of [
    ["in the club", { verified: false, member: true }],
    ["changing an RSVP", { verified: false, rsvp: true }],
  ] as const) {
    const out = world(w);
    assert.equal((await put({ status: "going" })).status, 200, label);
    assert.equal(out.wrote(), true, label);
  }
  for (const verified of [true, undefined]) {
    const out = world({ verified });
    assert.equal((await put({ status: "going" })).status, 200, String(verified));
    assert.equal(out.service.some((l) => l.table === "rsvps" || l.table === "org_members"), false, "a checked club costs no read");
  }
});

test("a By request event the viewer can't simply join: ask first, before the line", async () => {
  const w = world({ verified: false, partState: "ask" });
  const res = await put({ status: "going" });
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as { code?: string }).code, "ask_first");
  assert.equal(w.wrote(), false);
});

test("a failed read before the line is a 500, never a guess", async (t) => {
  t.mock.method(console, "error", () => {});
  const w = world({ verified: false, rsvpError: true });
  assert.equal((await put({ status: "going" })).status, 500);
  assert.equal(w.wrote(), false);
});

// ── Every screen that RSVPs or checks in asks first ────────────────────────

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.(tsx?|js)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(full);
  }
  return out;
}

test("every screen that sends an RSVP or a check-in goes through the ask", () => {
  const root = fileURLToPath(SRC_ROOT);
  const publicHtml = fileURLToPath(new URL("../public/html/", SRC_ROOT));
  const files = [...sourceFiles(root), ...sourceFiles(publicHtml)].filter((f) => !f.includes(`${join("app", "api")}`));
  const rsvpWriters = files.filter((f) => {
    const src = readFileSync(f, "utf8");
    return /\/rsvp`/.test(src) && /method:\s*"PUT"/.test(src);
  });
  const names = rsvpWriters.map((f) => f.slice(root.length)).sort();
  assert.deepEqual(names, [
    "app/campus/campus-home.tsx",
    "components/mobile/messages/cards/EventCardView.tsx",
    "components/mobile/messages/club/RsvpSheet.tsx",
  ]);
  for (const f of rsvpWriters) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /sendAfterUncheckedClubAsk\("rsvp"/, f);
    assert.match(src, /withUncheckedClubAck\(\{ status/, f);
  }
  const checkinWriters = files.filter((f) => /checkinApiPath\(eventId\), \{\s*method: "POST"/.test(readFileSync(f, "utf8")));
  assert.deepEqual(checkinWriters.map((f) => f.slice(root.length)), ["components/events/checkin/CheckinCodeForm.tsx"]);
  const form = readFileSync(checkinWriters[0], "utf8");
  assert.match(form, /sendAfterUncheckedClubAsk\(\s*"checkin"/);
  assert.match(form, /\{ acknowledged: clubUnchecked \}/);
  assert.match(form, /\{clubUnchecked \? <p style=\{uncheckedLineStyle\}>\{UNCHECKED_CLUB_LINE\}<\/p> : null\}/);
  // The QR page works out whether to show the line itself.
  const page = readFileSync(join(root, "app/campus/checkin/[id]/page.tsx"), "utf8");
  assert.match(page, /\.select\("name,handle,hidden_at,verified,join_policy,audience,campus_id"\)/);
  assert.match(page, /clubUnchecked,\n/);
  const landing = readFileSync(join(root, "components/events/checkin/CheckinLanding.tsx"), "utf8");
  assert.match(landing, /clubUnchecked=\{event\.clubUnchecked === true\}/);
});
