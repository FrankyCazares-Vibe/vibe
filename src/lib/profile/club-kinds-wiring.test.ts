/**
 * Source pins for club kinds (Dec 10, 2026), next to the pure tests in
 * club-kinds.test.ts:
 *
 *  1. WIRING. POST /api/orgs and PATCH /api/orgs/[slug] check `kinds` with
 *     parseClubKindsBody (400 with field "kinds"), POST before anything is
 *     read or written, PATCH only when the field is sent and through
 *     tagsWithKinds so old tags stay; the club reads return `kinds`.
 *  2. PRIVACY. A student's own picks (`users.interest_kinds`) are named only
 *     by the owner's routes and the pure libs. No other server file (public
 *     profile reads under src/app/api/users above all) may name the column,
 *     so nothing can select it for someone else. src/components is client
 *     code that only sends the owner's picks to those routes.
 *
 * Run with:
 *   node --test src/lib/profile/club-kinds-wiring.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

test("POST /api/orgs: kinds are checked before any read or write, and stored only when sent", () => {
  const src = read("src/app/api/orgs/route.ts");
  const post = src.slice(src.indexOf("export async function POST"));
  assert.ok(post.length > 0, "POST handler found");
  const parse = post.indexOf("const kindsParse = parseClubKindsBody(body.kinds);");
  assert.ok(parse > 0, "POST parses body.kinds");
  assert.match(
    post,
    /if \(!kindsParse\.ok\) return fail\(400, kindsParse\.code, kindsParse\.error, \{ field: "kinds" \}\);/,
  );
  const firstService = post.indexOf("createSupabaseServiceClient()");
  assert.ok(firstService > parse, "the kinds check comes before the first service-role call");
  assert.ok(post.includes("...(kindsParse.kinds ? { tags: kindsParse.kinds } : {}),"), "insert carries tags only when kinds were sent");
});

test("PATCH /api/orgs/[slug]: kinds only when sent, old tags kept", () => {
  const src = read("src/app/api/orgs/[slug]/route.ts");
  assert.match(
    src,
    /if \(body\.kinds !== undefined\) \{\s*const kinds = parseClubKindsBody\(body\.kinds\);\s*if \(!kinds\.ok\) return fail\(400, kinds\.code, kinds\.error, \{ field: "kinds" \}\);\s*if \(kinds\.kinds\) patch\.tags = tagsWithKinds\(org\.tags, kinds\.kinds\);\s*\}/,
  );
});

test("club reads return public kinds from orgs.tags", () => {
  assert.ok(read("src/app/api/orgs/route.ts").includes("kinds: clubKindsOf(o.tags),"), "Clubs list");
  assert.ok(read("src/app/api/orgs/[slug]/route.ts").includes("kinds: clubKindsOf(org.tags),"), "club GET");
  assert.ok(read("src/app/api/events/route.ts").includes("kinds: clubKindsOf(tags)"), "event club cards");
});

/** Owner-only routes and pure libs allowed to name `interest_kinds`. */
const OWNER_ONLY = new Set([
  "src/app/api/me/profile/route.ts",
  "src/app/api/me/profile-bootstrap/route.ts",
  "src/app/api/me/onboarding-step/route.ts",
  "src/app/api/me/onboarding-complete/route.ts",
  "src/app/onboarding/classic/route.ts",
  "src/lib/onboarding/finish.ts",
  "src/lib/profile/club-kinds.ts",
]);

function serverFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = join(dir, name);
    if (statSync(join(ROOT, rel)).isDirectory()) serverFiles(rel, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(rel);
  }
  return out;
}

test("privacy: only the owner's routes and pure libs name users.interest_kinds", () => {
  const files = [...serverFiles("src/app"), ...serverFiles("src/lib")].map((f) => relative(ROOT, join(ROOT, f)));
  const naming = files.filter((f) => read(f).includes("interest_kinds"));
  const strays = naming.filter((f) => !OWNER_ONLY.has(f));
  assert.deepEqual(strays, [], "a server file outside the owner routes names interest_kinds");
  assert.ok(naming.includes("src/app/api/me/profile-bootstrap/route.ts"), "the scan sees the owner read");
});

test("privacy: public profile reads never carry a person's picks", () => {
  for (const f of serverFiles("src/app/api/users")) {
    const src = read(f);
    assert.equal(src.includes("interest_kinds"), false, f);
    assert.equal(src.includes("interestKinds"), false, f);
  }
});

test("privacy: the owner's bootstrap reads the kinds for the signed-in id only", () => {
  const src = read("src/app/api/me/profile-bootstrap/route.ts");
  assert.match(src, /\.select\("interest_kinds,created_at"\)\s*\.eq\("id", user\.id\)/);
});
