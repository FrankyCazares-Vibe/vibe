/**
 * The New event sheet's "who will hear" line (who-hears.ts), Dec 9, 2026.
 *
 * Run with: node --test src/components/events/new-event/who-hears.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { whoHearsLine, WHO_HEARS_COPY } = await import(new URL("./who-hears.ts", import.meta.url).href);

test("a new Everyone event names members and followers", () => {
  assert.equal(whoHearsLine({ editing: false, visibility: "everyone" }), "Its members and followers get a notice.");
});

test("a new Members only event names members only", () => {
  assert.equal(whoHearsLine({ editing: false, visibility: "members" }), "Only its members get a notice.");
});

test("an edit names the three changes that send a notice, whatever the visibility", () => {
  for (const visibility of ["everyone", "members"] as const) {
    const line = whoHearsLine({ editing: true, visibility });
    assert.equal(line, WHO_HEARS_COPY.edit);
    assert.match(line, /day, time or place/);
    assert.match(line, /going or interested/);
  }
});

test("the words stay plain: no banned words, short", () => {
  const banned = /\b(org|orgs|organization|create|publish|attendees)\b/i;
  for (const w of Object.values(WHO_HEARS_COPY) as string[]) {
    assert.doesNotMatch(w, banned);
    assert.ok(w.length <= 90, w);
  }
});

test("the sheet prints the line under the Posting as line", () => {
  const body = readFileSync(new URL("./NewEventBody.tsx", import.meta.url), "utf8");
  assert.match(body, /import \{ whoHearsLine \} from "\.\/who-hears";/);
  assert.match(body, /whoHearsLine\(\{ editing: p\.editing, visibility: p\.visibility \}\)/);
  assert.ok(body.indexOf("{line ?") < body.indexOf("{hears ?"), "the line comes after Posting as");
});
