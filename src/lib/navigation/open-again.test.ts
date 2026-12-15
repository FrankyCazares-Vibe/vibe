/**
 * "Open it again" (open-again.ts, Dec 14, 2026 repair): a notice for the
 * address already on screen (a second update about the event that is open)
 * reaches the page, from the service worker, the store apps or a link.
 *
 * Run with:
 *   node --test src/lib/navigation/open-again.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const specifier = "./open-again.ts";
const o = (await import(specifier)) as typeof import("./open-again");
const ROOT = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");

const HERE = "https://connectvibe.app/orgs/canalrun?event=11111111-1111-4111-8111-111111111111";
const E = "11111111-1111-4111-8111-111111111111";

test("only the worker's own message carries an address", () => {
  assert.equal(o.openAgainUrl({ type: "OPEN_AGAIN", url: HERE }), HERE);
  assert.equal(o.openAgainUrl({ type: "PUSH_RECEIVED" }), null);
  assert.equal(o.openAgainUrl({ type: "OPEN_AGAIN", url: 5 }), null);
  assert.equal(o.openAgainUrl(null), null);
  assert.equal(o.openAgainUrl("OPEN_AGAIN"), null);
});

test("the same address is the same page: path and search, never the hash", () => {
  assert.equal(o.sameAddress(HERE, HERE), true);
  assert.equal(o.sameAddress(`/orgs/canalrun?event=${E}`, HERE), true, "a path from the store apps");
  assert.equal(o.sameAddress(`${HERE}#x`, HERE), true);
  assert.equal(o.sameAddress("/orgs/canalrun?event=22222222-2222-4222-8222-222222222222", HERE), false);
  assert.equal(o.sameAddress("/orgs/canalrun", HERE), false);
  assert.equal(o.sameAddress("https://elsewhere.example/orgs/canalrun?event=" + E, HERE), false);
});

test("the event asked for again is named only when the address is the one on screen", () => {
  assert.equal(o.eventAskedAgain(HERE, HERE), E);
  assert.equal(o.eventAskedAgain(`/orgs/canalrun?event=${E.toUpperCase()}`, HERE.replace(E, E.toUpperCase())), E);
  assert.equal(o.eventAskedAgain("/orgs/canalrun?event=22222222-2222-4222-8222-222222222222", HERE), null);
  assert.equal(o.eventAskedAgain("/orgs/canalrun", "https://connectvibe.app/orgs/canalrun"), null);
});

test("the store apps' word reaches every listener, and a listener that left hears nothing", () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const had = { window: g.window, document: g.document };
  g.window = new EventTarget();
  g.document = new EventTarget();
  try {
    const heard: string[] = [];
    const stop = o.listenOpenAgain((url) => heard.push(url));
    o.announceOpenAgain(HERE);
    assert.deepEqual(heard, [HERE]);
    stop();
    o.announceOpenAgain(HERE);
    assert.deepEqual(heard, [HERE]);
  } finally {
    g.window = had.window;
    g.document = had.document;
  }
});

test("the worker tells a window it only brought forward, and the store apps pass a tap for this page on", () => {
  const sw = read("public/sw.js");
  assert.match(
    sw,
    /if \(already\) \{\s*await already\.focus\(\)\.catch\(\(\) => \{\}\);\s*try \{\s*already\.postMessage\(\{ type: "OPEN_AGAIN", url \}\);/,
  );
  const bridge = read("src/components/native/NativeBridge.tsx");
  assert.match(bridge, /if \(target === currentPath\(\)\) announceOpenAgain\(target\);\s*else openPath\(target\);/);
  assert.equal(o.OPEN_AGAIN_MESSAGE, "OPEN_AGAIN");
});

test("the club page opens the event again, and an open event reads its updates again", () => {
  const linked = read("src/app/orgs/[handle]/linked-event.tsx");
  assert.match(linked, /listenOpenAgain\(\(url\) => \{\s*if \(eventAskedAgain\(url, window\.location\.href\) !== heldId\) return;\s*askedAgain\.current = heldId;\s*setAgain\(\(n\) => n \+ 1\);/);
  assert.match(linked, /if \(!forced && linkOpenedIn\(pageMarks\(\), heldId\)\) return;/);
  assert.match(linked, /\}, \[heldId, again\]\);/);
  const block = read("src/components/events/updates/EventUpdatesBlock.tsx");
  assert.match(block, /if \(eventAskedAgain\(url, window\.location\.href\) === eventId\.toLowerCase\(\)\) setTries\(\(n\) => n \+ 1\);/);
});
