// The four club features as campus-home.tsx wires them (Dec 16, 2026, SPEC
// sections 1, 2 and 4). Source checks: the parts themselves have their own tests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const home = read("app/campus/campus-home.tsx");
const sheet = read("components/events/opened/OpenedEventSheet.tsx");

test("Post again: the card's layer opens the sheet in copy mode with the event's own club", () => {
  assert.match(home, /\| \{ kind: "post_again" \}/, "the action kind exists");
  assert.match(
    home,
    /action\.kind === "post_again"\) \{\s*return \(\s*<CreateEventModal\s+copyOf=\{ev\}\s+eligibleOrgs=\{postAgainClubs\(ev\)\}/,
  );
  // Never Edit's empty list: the club is passed.
  assert.match(home, /export function postAgainClubs\(ev: Pick<CampusEvent, "org_id" \| "org">\): EligibleOrg\[\]/);
});

test("Post again: a past event's menu holds only what pastMenuKinds gives, and waits a tick between sheets", () => {
  const start = home.indexOf("export function PastEventSheet(");
  const body = home.slice(start, home.indexOf("export function EventCard(", start));
  assert.match(body, /pastMenuKinds\(\{ viewer_can_manage: ev\.viewer_can_manage, org_id: ev\.org_id \}\)/);
  assert.match(body, /menu=\{menu\}/);
  assert.doesNotMatch(body, /menu=\{\[\]\}/);
  assert.match(body, /window\.setTimeout\(\(\) => setStage\("again"\), 0\)/, "two vaul sheets never swap in one commit");
  assert.match(body, /<CreateEventModal\s+copyOf=\{ev\}/);
  assert.match(body, /announceClubEventsChanged\(ev\.org_id\)/, "the club page's list reads the new event");
  assert.doesNotMatch(body, /friendsGoingFor/, "an ended event asks for no friends");
});

test("Friends going: the card's footer and its opened sheet ask, never once it has ended", () => {
  assert.match(home, /<FriendsGoingForEvent eventId=\{ended \? null : ev\.id\} variant="compact" night=\{night\} \/>/);
  assert.match(home, /friendsGoingFor=\{ended \? null : ev\.id\}/);
  assert.match(sheet, /friendsGoingFor\?: string \| null;/);
  assert.match(sheet, /<FriendsGoingForEvent eventId=\{props\.friendsGoingFor\} variant="line" night=\{night\} \/>/);
});

test("Friends going: pick and slot rows draw it too (Clubs walk-ins, the club page's list, the Events tab)", () => {
  const start = home.indexOf("export function EventCard(");
  const body = home.slice(start);
  const rowAt = body.indexOf("<EventRowFace");
  assert.ok(rowAt > 0, "EventCard draws EventRowFace");
  const row = body.slice(rowAt, body.indexOf("/>\n    );", rowAt));
  assert.match(
    row,
    /friends=\{<FriendsGoingForEvent eventId=\{ended \? null : ev\.id\} variant="compact" night=\{night\} \/>\}/,
  );
  const face = read("components/campus/events/EventRowFace.tsx");
  assert.match(face, /friends\?: ReactNode;/);
  assert.match(face, /\{friends \?\? null\}/, "drawn for both pick and slot, outside the slot's check-in null");
});

test("Club post views on a computer: the club's officers get the chip, worded as how many", () => {
  assert.match(home, /const managesClubPost =\s*!viewerOwnsPost && \(post\.viewer_manages_club_post === true \|\| officerCanDelete\);/);
  assert.match(home, /const seesViewers = viewerOwnsPost \|\| managesClubPost;/);
  assert.match(home, /onClick=\{seesViewers \? \(\) => setShowViewers\(true\) : undefined\}/);
  assert.match(home, /expanded=\{seesViewers \? showViewers : undefined\}/);
  assert.match(home, /clubPost \? "See how many saw this" : "See who saw this"/);
});
