/**
 * Every join asks for notifications (Dec 11, 2026; launch checks B4, B5),
 * read as text in the follower-gates.test.ts style: the Board's Join tile,
 * the club's link (/c/<code> and /c/welcome) and the host that shows a
 * moment left for the next page. The rules themselves are pinned in
 * push-ask-view.test.ts.
 *
 * Run with:
 *   node --test src/components/push/push-moment-callers.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the Board's Join tile asks after a join or a request, as OrgJoinControl does", () => {
  const src = read("../mobile/messages/club/RoomComposer.tsx");
  const tile = src.slice(src.indexOf("function FollowerTile("));
  const change = tile.indexOf('if (out.kind === "change")');
  const ask = tile.indexOf('requestPushMoment("join")');
  assert.ok(change > 0 && ask > change, "the ask follows a successful change");
  assert.ok(ask < tile.indexOf("return;", change), "inside the change branch");
  assert.match(tile, /out\.next\.state === "member" \|\| out\.next\.state === "requested"/);
  assert.match(tile, /rel\.state !== out\.next\.state/);
});

test("the club's link leaves a pending moment for the club page, only for a new member", () => {
  const src = read("../../app/c/club-link-action.tsx");
  const leave = src.indexOf('requestPushMomentAfterNavigation("join")');
  assert.ok(leave > 0);
  assert.match(src, /if \(!decline && clubLinkJoined\(r\.data\)\) requestPushMomentAfterNavigation\("join"\)/);
  // Written after the failure returns and before the page goes.
  assert.ok(leave > src.indexOf("if (!r.ok) {"));
  assert.ok(leave < src.indexOf("router.push("));
  // /c/welcome's "Join <club>?" uses the same button.
  assert.match(read("../../app/c/welcome/page.tsx"), /<ClubLinkAction\s/);
});

test("the host takes a pending moment on a page change and removes it", () => {
  const src = read("./PushAsk.tsx");
  const host = src.slice(src.indexOf("export function PushMomentHost("));
  const effect = host.slice(host.indexOf("sessionStorage.getItem(PENDING_MOMENT_KEY)"));
  assert.ok(effect.length > 0);
  assert.ok(effect.indexOf("pendingMomentAction(") > 0);
  assert.ok(effect.indexOf("sessionStorage.removeItem(PENDING_MOMENT_KEY)") > 0);
  // Shown through the tap's own event, after the listener and the path ref are set up.
  assert.match(effect.slice(0, effect.indexOf("}, [pathname]);")), /requestPushMoment\(pending\.placement\)/);
  const order = ["pathRef.current = pathname", "addEventListener(PUSH_MOMENT_EVENT", "sessionStorage.getItem(PENDING_MOMENT_KEY)"];
  const at = order.map((needle) => host.indexOf(needle));
  assert.ok(at.every((i) => i > 0) && at[0] < at[1] && at[1] < at[2], "effects in this order");
});

test("inside an open drawer (a club's Board) the card sits in the drawer and its taps don't close it", () => {
  const src = read("./PushAsk.tsx");
  const host = src.slice(src.indexOf("export function PushMomentHost("));
  assert.match(host, /momentLayer<HTMLElement>\(document\)/);
  assert.match(host, /\(drawer \?\? document\.body\)\.appendChild\(box\)/);
  assert.match(host, /if \(drawer\) box\.addEventListener\("pointerdown", keep\)/);
  assert.match(host, /return createPortal\(/);
});
