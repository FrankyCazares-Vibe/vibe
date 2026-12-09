/**
 * The campus tour's bubbles (first run, Oct 24 2026; PLAN.md beats 9-12, 14,
 * and Franky's order that evening: feed, left, right): the order, which "Your
 * clubs" each window width points at, the parts each bubble brings in, the
 * dropped steps, the escaping, and the start rule both devices share.
 *
 * Run with:
 *   node --test src/lib/tour/campus-tour-steps.test.ts
 */

import test from "node:test";
import assert from "node:assert/strict";

// The .ts path through a variable, so tsc (no .ts imports) and node (no
// extensionless ones) both take it; the cast keeps the types.
const spec = "./campus-tour-steps.ts";
const {
  CAMPUS_TOUR_TARGETS: T,
  NEXT_TO_NETWORK,
  NEXT_TO_PROFILE,
  campusTourSteps,
  escapeTourText,
  feedBubble,
  phoneCampusTourSteps,
  PHONE_CLUBS_TARGET,
  PHONE_TONIGHT_TARGET,
  MESSAGES_TARGETS,
  messagesTourSteps,
  NETWORK_BUBBLE,
  OTTO_TARGETS,
  ottoTourSteps,
  PHONE_MESSAGES_STEPS,
  PHONE_OTTO_STEPS,
  TOUR_NEXT_LABEL,
  TOUR_ORDER,
  TOUR_PAGES,
  TOUR_SEEN_KEYS,
  tourHandoff,
  tourStartDecision,
  VERIFY_TIP_BODY,
  VERIFY_TIP_TITLE,
  withVerifyTip,
} = (await import(spec)) as typeof import("./campus-tour-steps");

/** A page where exactly these targets have a size. */
const page = (...shown: string[]) => (selector: string) => shown.includes(selector);

test("1400px and up: Otto, the feed, the left column's Your clubs, then Tonight (Franky's order)", () => {
  const steps = campusTourSteps("Indianapolis", page(T.otto, T.feed, T.tonight, T.clubsPanel, T.tabs));
  assert.deepEqual(
    steps.map((s) => s.selector),
    [T.otto, T.feed, T.clubsPanel, T.tonight],
  );
  assert.equal(steps[0]?.title, 'Hi again. I\'m <span class="accent">Otto</span>.');
  assert.equal(steps[0]?.body, "I live down here. Click me for what's new and your messages.");
  assert.equal(steps[1]?.title, 'This is Indianapolis, <span class="accent">live</span>.');
  assert.equal(steps[2]?.title, 'Your <span class="accent">clubs</span>.');
  assert.equal(steps[3]?.body, "School and club events at Indianapolis, tonight and this week.");
  // It ends on the right side, and its button goes on to the profile.
  assert.equal(steps[3]?.endLabel, NEXT_TO_PROFILE);
  // Only the last bubble carries an end label.
  assert.deepEqual(steps.slice(0, -1).map((s) => s.endLabel), [undefined, undefined, undefined]);
});

test("each bubble brings its own part of the page in, in order, and Otto's brings nothing", () => {
  const lit: string[] = [];
  const steps = campusTourSteps("Indianapolis", page(T.otto, T.feed, T.tonight, T.clubsPanel, T.tabs), (p) => lit.push(p));
  assert.equal(steps[0]?.onShow, undefined);
  for (const s of steps) s.onShow?.();
  assert.deepEqual(lit, ["feed", "clubs", "tonight"]);
  // Without a light, the steps still work (no first light).
  for (const s of campusTourSteps(null, page(T.otto, T.feed, T.tabs))) s.onShow?.();
});

test("1100-1399px with clubs: the folded strip above Tonight", () => {
  const steps = campusTourSteps("Bloomington", page(T.otto, T.feed, T.tonight, T.clubsFold, T.tabs));
  assert.deepEqual(steps.map((s) => s.selector), [T.otto, T.feed, T.clubsFold, T.tonight]);
  assert.equal(steps[2]?.body, "The newest Board update from each club you follow or join shows up here.");
});

test("1100-1399px with no clubs yet: the tabs, and the Clubs tab has every club, then Tonight", () => {
  const steps = campusTourSteps("Indianapolis", page(T.otto, T.feed, T.tonight, T.tabs));
  assert.deepEqual(steps.map((s) => s.selector), [T.otto, T.feed, T.tabs, T.tonight]);
  assert.equal(steps[2]?.title, 'Find your <span class="accent">clubs</span>.');
  assert.equal(steps[2]?.body, "The Clubs tab has every club at Indianapolis. Follow one and its updates come to you.");
  assert.equal(steps[2]?.endLabel, undefined);
  assert.equal(steps[3]?.endLabel, NEXT_TO_PROFILE);
});

test("900-1099px: no side columns, so no Tonight step; it ends on clubs and goes on to the profile", () => {
  const steps = campusTourSteps(null, page(T.otto, T.feed, T.tabs));
  assert.deepEqual(steps.map((s) => s.selector), [T.otto, T.feed, T.tabs]);
  assert.equal(steps[2]?.endLabel, NEXT_TO_PROFILE);
  assert.equal(steps[1]?.title, 'This is your campus, <span class="accent">live</span>.');
  assert.equal(steps[2]?.body, "The Clubs tab has every club on your campus. Follow one and its updates come to you.");
});

test("a step with nothing to point at is dropped, never floated mid-screen", () => {
  // Tonight drew nothing (both reads failed) and the orb isn't up.
  const steps = campusTourSteps("Indianapolis", page(T.feed, T.clubsPanel));
  assert.deepEqual(steps.map((s) => s.selector), [T.feed, T.clubsPanel]);
  assert.equal(steps[1]?.endLabel, NEXT_TO_PROFILE);
  // Nothing on the page at all: no tour.
  assert.deepEqual(campusTourSteps("Indianapolis", page()), []);
});

test("the left column wins over the strip when both measure (only one ever shows)", () => {
  const steps = campusTourSteps("Indianapolis", page(T.otto, T.feed, T.tonight, T.clubsPanel, T.clubsFold, T.tabs));
  assert.equal(steps[2]?.selector, T.clubsPanel);
});

test("the feed bubble points at the feed's first screen, not the whole column", () => {
  assert.equal(T.feed, "#campus-feed-top");
  assert.notEqual(T.tonight, ".tonight-feed-right");
});

test("no ask in the tour: no photo, no post, no agent promise", () => {
  const all = [
    ...campusTourSteps("Indianapolis", page(...Object.values(T))),
    ...phoneCampusTourSteps("Indianapolis"),
  ];
  for (const s of all) {
    assert.doesNotMatch(`${s.title} ${s.body}`, /photo|picture|banner|Tap \+|post text|threads|matches|Chat/i, s.selector);
  }
});

test("the campus name is escaped before it reaches the bubble's HTML", () => {
  assert.equal(escapeTourText(`<b>"A&B's"</b>`), "&lt;b&gt;&quot;A&amp;B&#39;s&quot;&lt;/b&gt;");
  const steps = campusTourSteps("<img src=x onerror=alert(1)>", page(T.feed, T.tonight, T.tabs));
  for (const s of steps) assert.doesNotMatch(`${s.title} ${s.body}`, /<img/);
  assert.equal(feedBubble("  ").title, 'This is your campus, <span class="accent">live</span>.');
});

test("phone: the Otto tab, the feed, Your clubs, the Tonight card, then the tabs, ending on the way to the profile", () => {
  const lit: string[] = [];
  const all = phoneCampusTourSteps("Indianapolis", () => true, (p) => lit.push(p));
  assert.deepEqual(all.map((s) => s.selector), [
    "#otto-mobile-tour-network-otto",
    "#otto-mobile-tour-feed",
    PHONE_CLUBS_TARGET,
    PHONE_TONIGHT_TARGET,
    "#otto-mobile-tour-tabs",
  ]);
  assert.equal(all[2]?.title, 'Your <span class="accent">clubs</span>.');
  assert.equal(all[2]?.body, "The newest Board update from each club you follow or join shows up here.");
  for (const s of all) s.onShow?.();
  assert.deepEqual(lit, ["feed", "clubs", "tonight"]);
  // The rest of this test reads the steps without the clubs band.
  const steps = all.filter((s) => s.selector !== PHONE_CLUBS_TARGET);
  assert.equal(steps[0]?.body, "That's me down here, the otto tab: what's coming up and what's new for you. Messages is right next door.");
  assert.deepEqual({ title: steps[1]?.title, body: steps[1]?.body }, feedBubble("Indianapolis"));
  assert.equal(steps[2]?.title, 'What\'s on <span class="accent">tonight</span>.');
  assert.equal(steps[3]?.title, 'Clubs and events, <span class="accent">one swipe over</span>.');
  assert.equal(steps[3]?.body, "Feed, Events, Clubs and Map. Every club on campus is under Clubs.");
  assert.equal(steps[3]?.endLabel, NEXT_TO_PROFILE);
});

test("phone: a hidden tab bar drops the Otto step rather than point at nothing", () => {
  const steps = phoneCampusTourSteps(null, (sel) => sel !== "#otto-mobile-tour-network-otto");
  assert.deepEqual(steps.map((s) => s.selector), ["#otto-mobile-tour-feed", PHONE_CLUBS_TARGET, PHONE_TONIGHT_TARGET, "#otto-mobile-tour-tabs"]);
});

test("phone: no Tonight card (nothing on tonight) drops only that step", () => {
  const steps = phoneCampusTourSteps(null, (sel) => sel !== PHONE_TONIGHT_TARGET);
  assert.deepEqual(steps.map((s) => s.selector), [
    "#otto-mobile-tour-network-otto",
    "#otto-mobile-tour-feed",
    PHONE_CLUBS_TARGET,
    "#otto-mobile-tour-tabs",
  ]);
});

test("start rule: the pending flag starts it even when this browser saw it (the shared laptop)", () => {
  const base = { leg: "campus" as const, pending: null, seen: false, welcome: false };
  assert.equal(tourStartDecision({ ...base, pending: "campus", seen: true }), "start");
  assert.equal(tourStartDecision({ ...base, pending: "campus", seen: true, welcome: true }), "start");
  assert.equal(tourStartDecision({ ...base, welcome: true }), "start");
  assert.equal(tourStartDecision({ ...base, welcome: true, seen: true }), "strip");
  assert.equal(tourStartDecision(base), "none");
  assert.equal(tourStartDecision({ ...base, seen: true }), "none");
});

// ── The school email tip (Dec 1, 2026) ─────────────────────────────────────

/** The tip's target on each device. */
const TIP_DESKTOP = T.otto;
const TIP_PHONE = "#otto-mobile-tour-tabs";

test("tip: someone with the check never sees it (and neither does a failed read)", () => {
  const steps = campusTourSteps("Indianapolis", page(T.otto, T.feed, T.tonight, T.clubsPanel, T.tabs));
  // `show` is false with the check, and on any read that failed: same list, same objects.
  assert.equal(withVerifyTip(steps, TIP_DESKTOP, false), steps);
  for (const s of steps) assert.notEqual(s.title, VERIFY_TIP_TITLE);
  // Only a real true shows it: a stray truthy value doesn't.
  assert.equal(withVerifyTip(steps, TIP_DESKTOP, "yes" as unknown as boolean), steps);
  const phone = phoneCampusTourSteps("Indianapolis");
  assert.equal(withVerifyTip(phone, TIP_PHONE, false), phone);
});

test("tip: without the check it goes last and takes the last button from the step before", () => {
  const steps = campusTourSteps("Indianapolis", page(T.otto, T.feed, T.tonight, T.clubsPanel, T.tabs));
  const out = withVerifyTip(steps, TIP_DESKTOP, true, page(T.otto));
  assert.equal(out.length, steps.length + 1);
  assert.deepEqual(out.slice(0, -2).map((s) => s.selector), steps.slice(0, -1).map((s) => s.selector));
  const before = out[out.length - 2]!;
  assert.equal(before.selector, T.tonight);
  assert.equal(before.endLabel, undefined, "the old last step now leads on to the tip");
  assert.equal(before.onShow, steps[steps.length - 1]!.onShow, "it still brings its part in");
  const tip = out[out.length - 1]!;
  assert.deepEqual(
    { selector: tip.selector, title: tip.title, body: tip.body, endLabel: tip.endLabel },
    { selector: TIP_DESKTOP, title: VERIFY_TIP_TITLE, body: VERIFY_TIP_BODY, endLabel: NEXT_TO_PROFILE },
  );
  // The input list isn't changed.
  assert.equal(steps[steps.length - 1]!.endLabel, NEXT_TO_PROFILE);
});

test("tip: on a narrow window it goes last too, after the clubs step", () => {
  const steps = campusTourSteps(null, page(T.otto, T.feed, T.tabs));
  const out = withVerifyTip(steps, TIP_DESKTOP, true, page(T.otto));
  assert.deepEqual(out.map((s) => s.selector), [T.otto, T.feed, T.tabs, TIP_DESKTOP]);
  assert.equal(out[2]!.endLabel, undefined);
  assert.equal(out[3]!.title, VERIFY_TIP_TITLE);
  assert.equal(out[3]!.endLabel, NEXT_TO_PROFILE);
});

test("tip: an empty tour stays empty", () => {
  assert.deepEqual(withVerifyTip([], TIP_DESKTOP, true), []);
  assert.deepEqual(withVerifyTip([], TIP_PHONE, false), []);
});

test("tip: no target on the page, no tip (it never floats mid-screen)", () => {
  const steps = campusTourSteps("Indianapolis", page(T.feed, T.tonight, T.tabs));
  assert.equal(withVerifyTip(steps, TIP_DESKTOP, true, page(T.feed, T.tonight, T.tabs)), steps);
  const phone = phoneCampusTourSteps(null, (sel) => sel !== TIP_PHONE);
  assert.equal(withVerifyTip(phone, TIP_PHONE, true, (sel) => sel !== TIP_PHONE), phone);
});

test("tip: the phone tour ends on it, after the tabs", () => {
  const phone = phoneCampusTourSteps("Indianapolis");
  const out = withVerifyTip(phone, TIP_PHONE, true);
  assert.deepEqual(out.slice(-2).map((s) => [s.selector, s.endLabel]), [
    [TIP_PHONE, undefined],
    [TIP_PHONE, NEXT_TO_PROFILE],
  ]);
  assert.equal(out[out.length - 1]!.title, VERIFY_TIP_TITLE);
});

test("tip: its words name the mark the profile shows, say it's optional, and link to Settings", async () => {
  assert.equal(VERIFY_TIP_TITLE, 'Want the school email <span class="accent">check</span>?');
  // Optional, and true: opening other people's résumés is the one thing that needs the check.
  assert.match(VERIFY_TIP_BODY, /^It's optional\. Everything works without it except opening other people's résumés\. /);
  assert.doesNotMatch(VERIFY_TIP_BODY, /everything works without it\./i);
  // The exception the words name is the real gate: someone else's résumé needs the viewer's check.
  const { readFileSync } = await import("node:fs");
  const gate = readFileSync(new URL("../profile/hidden-fields.ts", import.meta.url), "utf8");
  assert.match(gate, /return f\.viewerVerified && !f\.ownerRestricted && !f\.layoutHidesResume;/);
  assert.match(VERIFY_TIP_BODY, /"School email confirmed\."/);
  assert.match(VERIFY_TIP_BODY, /<a href="\/settings#school-email"[^>]*>Settings<\/a>/);
  // Only our own words: one link, no other tags, no names or server text.
  assert.equal((VERIFY_TIP_BODY.match(/<[a-z]/g) ?? []).length, 1);
  assert.doesNotMatch(`${VERIFY_TIP_TITLE} ${VERIFY_TIP_BODY}`, /verified student|unverified|must|required/i);
});

test("tip: both devices ask for it only when this visit's read said no check", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
  const desktop = read("src/app/campus/campus-home.tsx");
  assert.match(desktop, /\.then\(\(j: \{ school_verified\?: unknown \} \| null\) => j\?\.school_verified === false\)\s*\.catch\(\(\) => false\)/);
  assert.match(desktop, /CAMPUS_TOUR_TARGETS\.otto,\s*needsCheck === true,\s*targetHasSize,/);
  const phone = read("src/components/mobile/use-mobile-tour.ts");
  assert.match(phone, /needsSchoolCheck: j\?\.school_verified === false,/);
  assert.match(phone, /const NO_CAMPUS_FACTS: CampusFacts = \{ shortName: null, needsSchoolCheck: false \};/);
  assert.match(phone, /"#otto-mobile-tour-tabs",\s*facts\.needsSchoolCheck,\s*targetHasSize,/);
  // No module-level flag that an earlier read could leave on.
  assert.doesNotMatch(phone, /^let needsSchoolCheck/m);
});

// ── One tour, five pages (Dec 3, 2026) ─────────────────────────────────────

test("one order on both devices: Campus, profile, Network, Messages, then Otto, and it ends there", () => {
  assert.deepEqual([...TOUR_ORDER], ["campus", "profile", "network", "messages", "otto"]);
  assert.deepEqual(tourHandoff("campus"), { next: "profile", dest: "/profile" });
  assert.deepEqual(tourHandoff("profile"), { next: "network", dest: "/network" });
  assert.deepEqual(tourHandoff("network"), { next: "messages", dest: "/messages" });
  assert.deepEqual(tourHandoff("messages"), { next: "otto", dest: "/otto" });
  assert.equal(tourHandoff("otto"), null);
  assert.deepEqual(TOUR_PAGES, { campus: "/campus", profile: "/profile", network: "/network", messages: "/messages", otto: "/otto" });
  // Each part's button names the next; the last says Got it.
  assert.deepEqual(TOUR_NEXT_LABEL, {
    campus: "Next: your profile →",
    profile: "Next: your people →",
    network: "Next: your messages →",
    messages: "Next: Otto →",
    otto: "Got it",
  });
  assert.equal(NEXT_TO_PROFILE, TOUR_NEXT_LABEL.campus);
  assert.equal(NEXT_TO_NETWORK, TOUR_NEXT_LABEL.profile);
  // Every part has its own seen key, all different.
  assert.equal(new Set(Object.values(TOUR_SEEN_KEYS)).size, TOUR_ORDER.length);
});

test("Messages, computer: the inbox and Your week, or the whole frame on the older page; then on to Otto", () => {
  const M = MESSAGES_TARGETS;
  const both = messagesTourSteps(page(M.inbox, M.week, M.frame));
  assert.deepEqual(both.map((s) => s.selector), [M.inbox, M.week]);
  assert.equal(both[0]!.title, 'Your <span class="accent">messages</span>.');
  assert.match(both[0]!.body, /waits in Requests\.$/);
  assert.deepEqual(both.map((s) => s.endLabel), [undefined, "Next: Otto →"]);
  const older = messagesTourSteps(page(M.frame));
  assert.deepEqual(older.map((s) => [s.selector, s.endLabel]), [[M.frame, "Next: Otto →"]]);
  assert.deepEqual(messagesTourSteps(page()), [], "nothing drawn: no bubble (the part hands on)");
});

test("Otto, computer: what needs you, what's coming up and new, then Stats and Settings; it ends the tour", () => {
  const O = OTTO_TARGETS;
  const all = ottoTourSteps(page(O.ready, O.coming, O.tabs));
  assert.deepEqual(all.map((s) => s.selector), [O.ready, O.coming, O.tabs]);
  assert.equal(all[2]!.endLabel, "Got it");
  assert.deepEqual(ottoTourSteps(page(O.tabs)).map((s) => [s.selector, s.endLabel]), [[O.tabs, "Got it"]]);
});

test("the later parts only show: no asks, nothing Otto doesn't do", () => {
  const all = [
    NETWORK_BUBBLE,
    ...messagesTourSteps(() => true),
    ...PHONE_MESSAGES_STEPS,
    ...ottoTourSteps(() => true),
    ...PHONE_OTTO_STEPS,
  ];
  for (const s of all) assert.doesNotMatch(`${s.title} ${s.body}`, /photo|Drop your|Tell people|thinks|knows|bounce|requests waiting/i);
});

test("every target the later parts point at is drawn by the screen it names", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (path: string) => readFile(new URL(`../../../${path}`, import.meta.url), "utf8");
  const has = async (path: string, anchor: string) => assert.ok((await read(path)).includes(anchor), `${path}: ${anchor}`);
  await has("src/components/network/NetworkPageClient.tsx", 'id="network-tabs"');
  await has("src/components/desktop/messages/InboxWide.tsx", 'className="vibe-inbox-wide"');
  await has("src/components/desktop/messages/InboxWide.tsx", 'role="tablist"');
  await has("src/components/desktop/messages/WeekBand.tsx", 'className="vibe-band"');
  await has("src/app/messages/MessagesSwitch.tsx", 'className="vibe-messages-iframe"');
  await has("src/components/mobile/messages/home/MessagesHome.tsx", 'role="tablist" aria-label="Show"');
  await has("src/components/mobile/messages/home/YourWeek.tsx", 'aria-labelledby="your-week-heading"');
  await has("src/components/otto/OttoDeskColumns.tsx", 'className="odc-col odc-c1"');
  await has("src/components/otto/OttoDeskColumns.tsx", 'className="odc-col odc-c2"');
  await has("src/components/otto/OttoPageClient.tsx", 'className="odc-tabs"');
  await has("src/components/mobile/OttoMobile.tsx", 'className="odm-top"');
  await has("src/components/mobile/OttoDeskParts.tsx", 'className="odm-seg"');
});

test("the hand-ons outside this file follow the same order", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = (path: string) => readFile(new URL(`../../../${path}`, import.meta.url), "utf8");
  // The static profile page can't import tourHandoff: it hands on to Network by hand.
  const profile = await read("public/html/profile.html");
  const at = profile.indexOf("(function maybeStartProfileTour()");
  assert.ok(at > 0, "profile.html: the profile part of the tour");
  const part = profile.slice(at, profile.indexOf("})();", at));
  assert.match(part, /localStorage\.setItem\('vibe_tour_pending', 'network'\)/);
  assert.match(part, /window\.location\.href = '\/network\?welcome=1'/);
  assert.ok(part.includes(`endLabel: '${NEXT_TO_NETWORK}'`), "its last button names Network");
  // It shows and asks for nothing (the Oct 24 rule), as the campus part.
  assert.doesNotMatch(part, /Add a photo|Drop your|first post|Tell people|Otto will/);
  // The phone: every leg's last button and hand-on come from the shared tables.
  const phone = await read("src/components/mobile/use-mobile-tour.ts");
  assert.match(phone, /TOUR_NEXT_LABEL\[leg\]/);
  assert.match(phone, /const handoff = tourHandoff\(leg\)/);
  for (const [file, leg] of [
    ["src/components/mobile/NetworkMobile.tsx", "network"],
    ["src/components/mobile/MessagesMobile.tsx", "messages"],
    ["src/components/mobile/OttoMobile.tsx", "otto"],
  ] as const) {
    assert.match(await read(file), new RegExp(`useMobileTour\\((mini \\? null : )?"${leg}"\\)`), file);
  }
  // The computer: Campus hands on itself; Network, Messages and Otto run through the shared hook.
  assert.match(await read("src/app/campus/campus-home.tsx"), /tourHandoff\("campus"\)/);
  for (const [file, leg] of [
    ["src/components/network/NetworkPageClient.tsx", "network"],
    ["src/app/messages/MessagesSwitch.tsx", "messages"],
    ["src/components/otto/OttoPageClient.tsx", "otto"],
  ] as const) {
    assert.match(await read(file), new RegExp(`useDesktopTourPart\\("${leg}"`), file);
  }
  // Settings > Replay tour starts where the tour always starts, with every part's seen key cleared.
  const settings = await read("src/components/settings/SettingsClient.tsx");
  assert.match(settings, /for \(const key of Object\.values\(TOUR_SEEN_KEYS\)\) localStorage\.removeItem\(key\)/);
  assert.match(settings, /localStorage\.setItem\("vibe_tour_pending", "campus"\)/);
  assert.match(settings, /router\.push\(`\$\{TOUR_PAGES\.campus\}\?welcome=1`\)/);
});
