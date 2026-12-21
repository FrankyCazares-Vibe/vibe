/**
 * Source checks on the New event sheet (round 5, Dec 7, 2026): its words,
 * the key's rule, what Post sends, and the guards on the way out. The rules
 * themselves are tested in src/lib/events/new-event-form.test.ts.
 *
 * Run with: node --test src/components/events/new-event/new-event-sheet.test.ts
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const DIR = new URL("./", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, DIR), "utf8");
const files = readdirSync(DIR).filter((f) => f.endsWith(".tsx") || (f.endsWith(".ts") && !f.endsWith(".test.ts")));
const noComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

/** Every quoted string and JSX text run: what a person can read or hear. */
function words(src: string): string[] {
  const code = noComments(src);
  const quoted = [...code.matchAll(/"([^"\n]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? "");
  const jsx = [...code.matchAll(/>([^<>{}\n]*[A-Za-z][^<>{}\n]*)</g)].map((m) => m[1]);
  return [...quoted, ...jsx].filter((w) => !w.startsWith("@/") && !w.startsWith("./"));
}

test("the sheet never says the old form's words", () => {
  const banned = /\b(create|creating|publish|on behalf of|verified org|attendees|org)\b/i;
  for (const f of files) {
    for (const w of words(read(f))) assert.doesNotMatch(w, banned, `${f}: "${w}"`);
  }
});

test("the sheet's own words, as the boards have them", () => {
  const body = read("NewEventBody.tsx");
  for (const w of ['"Edit event."', '"New event."', '"Post event"', '"Posting…"', '"Save changes"', '"Saving…"', `"What's happening?"`, '"Add a time"', '"Add a place"', '"Add details"', '"Changes show right away."', '"Changes show for members right away."']) {
    assert.ok(body.includes(w), `NewEventBody says ${w}`);
  }
  assert.match(body, /`Posting as \$\{p\.club\.name\}\. Your name isn't on it\.`/);
  // The hint under More names all three (Dec 11, 2026): REQUEST_COPY.moreHint.
  assert.match(read("More.tsx"), />More<\/span>[\s\S]*\{REQUEST_COPY\.moreHint\}/);
  assert.match(read("SheetParts.tsx"), /Post one again/);
  assert.match(read("NewEventSheet.tsx"), /message: "Posted\. It's in Events\."/);
});

test("the key: the line style while off, the ink key when ready; never while a picture uploads", () => {
  const body = read("NewEventBody.tsx");
  assert.match(body, /variant: p\.ready \|\| p\.busy \? "primary" : "secondary", block: true/);
  assert.match(body, /if \(p\.ready\) p\.onSubmit\(\);/);
  const sheet = read("NewEventSheet.tsx");
  // "Clubs you invite" with no club picked keeps it off too (Dec 11, 2026), and the line under it says so.
  assert.match(sheet, /const ready = !busy && !cover\.uploading && !!club && canPost\(title, when\) && \(!editing \|\| dirty\) && inviteOk;/);
  assert.match(sheet, /const inviteOk = !inviteChecked \|\| inviteListOk\(visibility, values\.invitedOrgIds \?\? \[\]\);/);
  // Checked only when this edit chose "Clubs you invite" or touched the list: a title edit still saves.
  assert.match(sheet, /const inviteChecked = visibility === "invited" && \(!editing \|\| initial\.visibility !== "invited" \|\| inviteTouched\);/);
  assert.match(sheet, /inviteMissing=\{inviteChecked && invited\.length === 0\}/);
  assert.match(body, /const line = p\.inviteMissing\s*\? REQUEST_COPY\.pickOne/);
});

test("Post sends who can see it, By request, and the invited clubs only for Clubs you invite", () => {
  const sheet = read("NewEventSheet.tsx");
  const post = sheet.slice(sheet.indexOf('"/api/events", {'), sheet.indexOf('failure: "Couldn\'t post the event."'));
  assert.match(post, /org_id: orgId,\s*visibility,\s*admission: values\.admission,/);
  assert.match(post, /visibility === "invited" \? \{ invited_org_ids: sortedIds\(values\.invitedOrgIds\) \} : \{\}/);
  // Members only is never By request: the value sent goes through admissionFor.
  assert.match(sheet, /admission: admissionFor\(visibility, admission\),/);
  // An edit sends only what changed, the invite list compared as a set (editChanges).
  assert.match(sheet, /editChanges\(initialValues, values\)/);
  // A list that couldn't be read is never sent and its picker isn't drawn.
  assert.match(sheet, /const inviteListUnknown = !!editing && initial\.visibility === "invited" && !Array\.isArray\(editing\.invited_clubs\);/);
  assert.match(sheet, /if \(inviteListUnknown\) delete changes\.invited_org_ids;/);
  assert.match(sheet, /picker: club && !inviteListUnknown \? \(\s*<InvitedClubsPicker\s*key=\{club\.id\}/);
  // Another host club drops the invites.
  assert.match(sheet, /setOrgId\(id\)/);
  assert.match(sheet, /setInvited\(\[\]\);/);
});

test("the invite picker searches the host's campus, offers only checked clubs, and stops at 10", () => {
  const picker = read("InvitedClubsPicker.tsx");
  // Always pinned to a campus: without &campus= the route widens a search to the whole school.
  assert.match(picker, /\/api\/orgs\?filter=discover&q=\$\{encodeURIComponent\(q\)\}&campus=\$\{encodeURIComponent\(campusId\)\}/);
  assert.match(picker, /window\.setTimeout\([\s\S]{0,600}\}, 250\);/, "debounced 250 ms");
  assert.match(picker, /if \(q\.length < 2 \|\| full \|\| !campusId\) return;/, "2 letters first, and a campus");
  // A failed search draws nothing, not "No clubs match".
  assert.match(picker, /rows: r\.ok \? asClubs\(r\.data\.orgs\) : null/);
  assert.match(picker, /o\.verified === true && o\.id !== hostOrgId && !taken\.has\(o\.id\)/);
  assert.match(picker, /const full = chosen\.length >= INVITED_CLUBS_MAX;/);
  assert.match(picker, /aria-label=\{REQUEST_COPY\.removeChip\(c\.name\)\}/);
  for (const key of ["inviteLabel", "searchPlaceholder", "inviteButton", "inviteMax", "noMatches"]) {
    assert.match(picker, new RegExp(`REQUEST_COPY\\.${key}\\b`), key);
  }
});

test("Post sends no icon (new events have none) and only a picture that uploaded", () => {
  const sheet = read("NewEventSheet.tsx");
  const post = sheet.slice(sheet.indexOf('"/api/events", {'), sheet.indexOf('failure: "Couldn\'t post the event."'));
  assert.ok(post.length > 0);
  assert.doesNotMatch(post, /\bicon\b/);
  assert.match(post, /typeof cover\.coverKey === "string" \? \{ cover_key: cover\.coverKey \}/);
});

test("every way out asks first when something is typed, and waits while a write is out", () => {
  const sheet = read("NewEventSheet.tsx");
  assert.match(sheet, /if \(busy\) return;\s*if \(cover\.pending\) cover\.cancelPick\(\);\s*else if \(asking\) setAsking\(false\);\s*else if \(dirty\) setAsking\(true\);\s*else onClose\(\);/);
  assert.match(sheet, /useLayerHistory\(true, onClose,/);
  const frame = read("NewEventFrame.tsx");
  assert.match(frame, /if \(open\) return;\s*onRequestClose\(\);/);
  assert.match(frame, /onClose=\{onRequestClose\}/);
  // The cropper is portalled to <body>. A mounted vaul drawer can't switch
  // `modal` (its Overlay's hooks change count and React throws), so on a phone
  // the drawer steps aside while the cropper is up.
  assert.doesNotMatch(frame, /\smodal=\{/);
  assert.match(read("NewEventBody.tsx"), /if \(p\.phone && cropper\) return cropper;/);
});

test("a drag down that the sheet answers by asking first goes back up (vaul leaves it where the finger let go)", async () => {
  const specifier = "./settle-back.ts";
  const { settleBack } = (await import(new URL(specifier, DIR).href)) as typeof import("./settle-back");
  const el = (isConnected: boolean) => ({ isConnected, style: { transform: "translate3d(0px, 300px, 0px)", transition: "none", opacity: "0.4" } });
  const drawer = el(true);
  const overlay = el(true);
  assert.equal(settleBack(drawer, overlay), true);
  assert.equal(drawer.style.transform, "translate3d(0, 0, 0)");
  assert.match(drawer.style.transition, /^transform 0\.5s cubic-bezier\(0\.32, 0\.72, 0, 1\)$/);
  assert.equal(overlay.style.opacity, "1");
  // A sheet that did close is gone a frame later: nothing to put back.
  const gone = el(false);
  assert.equal(settleBack(gone, overlay), false);
  assert.equal(gone.style.transform, "translate3d(0px, 300px, 0px)");
  assert.equal(settleBack(null, null), false);
  // The frame passes every close on first, then settles what is still there a frame later.
  const frame = read("NewEventFrame.tsx");
  assert.match(frame, /onRequestClose\(\);\s*\/\/[^\n]*\n\s*window\.requestAnimationFrame\(\(\) => settleBack\(drawerRef\.current, overlayRef\.current\)\);/);
  assert.match(frame, /<Drawer\.Overlay ref=\{overlayRef\}/);
  assert.match(frame, /<Drawer\.Content\s+ref=\{drawerRef\}/);
});

test("closing on a phone hands focus back to what opened the sheet", () => {
  const frame = read("NewEventFrame.tsx");
  assert.match(frame, /onCloseAutoFocus=\{\(e\) => \{\s*e\.preventDefault\(\);\s*onReturnFocus\?\.\(\);/);
  const body = read("NewEventBody.tsx");
  assert.match(body, /if \(opener && opener\.isConnected\) opener\.focus\(\{ preventScroll: true \}\);/);
  assert.match(body, /onReturnFocus=\{returnFocus\}/);
});

test("re-tapping the picked day changes nothing (an event under way keeps its start)", () => {
  assert.match(read("NewEventBody.tsx"), /if \(dayKey === when\.dayKey\) return;/);
});

test("Night and Light come from the tokens: no dark colour is written into the sheet", () => {
  for (const f of files) {
    // Shadows are the one place a dark rgba belongs (CardSheet's own numbers).
    const code = noComments(read(f)).replace(/boxShadow:[^\n]*/g, "");
    assert.doesNotMatch(code, /#(0C0B0B|161515|1D1C1B|141416|000000)\b/i, f);
    assert.doesNotMatch(code, /rgba\(\s*(0|8|12|20|22),\s*\d+,\s*\d+/, f);
  }
});

test("while the day is being picked, the empty place and details rows stay on the card and lead back", () => {
  const body = read("NewEventBody.tsx");
  // No row goes quiet just because the picker is open (only the time row, which the picker itself is).
  assert.doesNotMatch(body, /open && !p\.location\.trim\(\) \? undefined/);
  assert.doesNotMatch(body, /open && !p\.description\.trim\(\) \? undefined/);
  assert.match(body, /placeholder: "Add a place", onPress: openPlace \}/);
  assert.match(body, /placeholder: "Add details", onPress: openDetails \}/);
  // A tap on one leaves the picker for that row's editor.
  assert.match(body, /const openPlace = \(\) => \{\s*p\.setPickerOpen\(false\);\s*p\.setPlaceOpen\(true\);\s*\};/);
  assert.match(body, /const openDetails = \(\) => \{\s*p\.setPickerOpen\(false\);\s*p\.setDetailsOpen\(true\);\s*\};/);
  // The tile and the time row still open and close the picker.
  assert.match(body, /onTile=\{togglePicker\}/);
  assert.match(body, /time: \{ text: timeText, placeholder: "Add a time", onPress: open && !timeText \? undefined : togglePicker/);
});

test("the picker has a Done at its foot that closes it and puts focus back on the date tile", () => {
  const picker = read("WhenPicker.tsx");
  // The line button, small, on its own right-aligned row after the Ends line.
  assert.match(picker, /justifyContent: "flex-end"[^\n]*\n\s*<button type="button" onClick=\{onDone\} className=\{vbButton\(\{ variant: "secondary", size: "sm" \}\)\}>\s*Done\s*<\/button>/);
  assert.ok(picker.indexOf(">\n          Done") > picker.indexOf("End 30 minutes later"), "Done sits under the Ends line");
  // Clear of the "+" above it, so a run of taps on "+" never closes the picker.
  assert.match(picker, /justifyContent: "flex-end", marginTop: 16 \}/);
  const body = read("NewEventBody.tsx");
  assert.match(body, /onDone=\{donePicking\}/);
  assert.match(body, /const donePicking = \(\) => \{[\s\S]*?getAttribute\("aria-controls"\) === pickerId\);\s*p\.setPickerOpen\(false\);\s*tileButton\?\.focus\(\{ preventScroll: true \}\);/);
});

test("Escape while picking closes the picker, never the sheet, even with focus still on the date tile", () => {
  const body = read("NewEventBody.tsx");
  // One wrapper holds the card (where the tile that opened the picker is) and the picker,
  // marked and listening only while the picker is open.
  assert.match(body, /<div style=\{\{ display: "contents" \}\} data-keeps-escape=\{open \? "" : undefined\} onKeyDown=\{open \? keepEscape : undefined\}>\s*<EventFace/);
  const wrapped = body.slice(body.indexOf("data-keeps-escape={open"), body.indexOf("{failure && failure.field === null"));
  assert.ok(wrapped.includes("<WhenPicker"), "the picker sits inside the Escape wrapper");
  // On a computer the key is stopped before DesktopDialog's own onKeyDown closes the sheet.
  assert.match(body, /const keepEscape = \(e: KeyboardEvent<HTMLDivElement>\) => \{\s*if \(e\.key !== "Escape" \|\| e\.nativeEvent\.isComposing\) return;\s*e\.stopPropagation\(\);\s*e\.preventDefault\(\);\s*donePicking\(\);/);
  // The picker no longer keeps its own copy (it would stop the key before the wrapper).
  const picker = read("WhenPicker.tsx");
  assert.doesNotMatch(picker, /data-keeps-escape/);
  // On a phone Radix hears Escape first (a capture listener), so the drawer holds it for the picker.
  const frame = read("NewEventFrame.tsx");
  assert.match(frame, /onEscapeKeyDown=\{\(e\) => \{\s*if \(e\.target instanceof Element && e\.target\.closest\("\[data-keeps-escape\]"\)\) e\.preventDefault\(\);/);
});

test("Post again (Dec 16, 2026): a NEW event filled from copyOf, a week on, its picture by event id", () => {
  const sheet = read("NewEventSheet.tsx");
  const body = read("NewEventBody.tsx");
  assert.match(body, /p\.editing \? "Edit event\." : p\.copying \? "Post again\." : "New event\."/);
  // Filled from the source: title, details, place, who can see it, By request, the invited clubs.
  assert.match(sheet, /const source = editing \?\? copyOf;/);
  for (const f of ["title: source\\?\\.title", "description: source\\?\\.description", "location: source\\?\\.location", "visibility: eventVisibility\\(source\\)", "admission: eventAdmissionOf\\(source\\?\\.admission\\)", "Array\\.isArray\\(source\\?\\.invited_clubs\\)"]) {
    assert.match(sheet, new RegExp(f), f);
  }
  // The date: the same weekday and time one week on (the rule is tested in new-event-form.test.ts).
  assert.match(sheet, /: copyOf\s*\? nextWeekSameTime\(copyOf\.starts_at, copyOf\.ends_at, nowMs \|\| Date\.now\(\)\)/);
  // A copy never keeps the source's instants (those are an edit's): its start is new.
  assert.match(sheet, /startMs: editing \? Date\.parse\(editing\.starts_at\) : null,/);
  // Posted with POST like any new event; the picture as copy_cover_from only while it's still the one shown.
  const post = sheet.slice(sheet.indexOf('"/api/events", {'), sheet.indexOf('failure: "Couldn\'t post the event."'));
  assert.match(post, /method: "POST"/);
  assert.match(post, /copyCover && copyOf \? \{ copy_cover_from: copyOf\.id \} : \{\}/);
  assert.doesNotMatch(post, /cover_key: copyOf/, "never a key from the browser");
  assert.match(sheet, /const copyCover = !!copyOf && cover\.coverKey === undefined && !cover\.uploading && !!cover\.preview;/);
  // The club is the source's, fixed: no club picker.
  assert.match(sheet, /orgs=\{source \? \[\] : eligibleOrgs\}/);
  // An edit is still PATCH with only what changed, and "Post one again" rows stay off both.
  assert.match(sheet, /editing\s*\? await vibeRequest<\{ event\?: unknown \}>\(`\/api\/events\/\$\{encodeURIComponent\(editing\.id\)\}`, \{\s*method: "PATCH",\s*json: changes,/);
  assert.match(sheet, /againRows=\{source \|\| title\.trim\(\) \? \[\] : againRows\(recent\)\}/);
  // A copy with no day (the March gap) opens on the picker, and the title doesn't take focus from it.
  assert.match(sheet, /useState\(\(\) => !!copyOf && initial\.when\.dayKey === null\)/);
  assert.match(body, /autoFocus=\{!p\.phone && !p\.editing && !p\.copying\}/);
});
