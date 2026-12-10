/**
 * Every word the phone onboarding says (wave plan
 * `handoffs/2026-09-16-wave-plan-follow-onboarding-edit.md` §8 B12S item 1,
 * with critic `wave-plan-sections/critic-W3.md` M7).
 *
 * ONE TABLE, THREE READERS. The phone steps (`OnboardingMobile.tsx` and the
 * `Step*.tsx` files next to this one) render these strings, and the static
 * desktop page (`public/html/onboarding.html`, B13) carries a character-for-
 * character copy whose `JSON.stringify` a parity script compares with this
 * one. So a string changes HERE first, and the curly quotes, dashes, ellipses,
 * arrows, ✓ and ✗ are part of the strings, not decoration.
 *
 * Club button, chip, meta and disclosure words are NOT here: they come from
 * `ORG_COPY` in `src/lib/orgs/join-copy.ts`, the one table every club surface
 * shares. Photo upload errors come from `PHOTO_ERROR_COPY` in
 * `src/lib/profile/avatar-upload.ts`.
 *
 * `people.group*` labels are duplicated in `src/lib/onboarding/social-steps.ts`
 * (a lib must not import a component folder); `social-steps.test.ts` asserts
 * the two stay equal.
 *
 * No imports, so node tests load it under plain type stripping.
 */

/** `Object.freeze`, all the way down, so no importer can edit the shared table. */
function freezeDeep<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === "object") freezeDeep(child as object);
  }
  return Object.freeze(value);
}

export const ONB_COPY = freezeDeep({
  header: {
    back: "Back",
    // Dec 10: seven counted steps. The school email screen, for accounts that
    // haven't confirmed one, comes after them and keeps the 7.
    progress: "{n} of 7",
    skip: "Skip",
    replay: "REPLAY MODE",
  },
  hello: {
    // First run, Oct 24 2026 (handoffs/2026-10-23-onboarding-review/PLAN.md
    // beat 2): clubs in the hello, "who's here" (never "who's around": Vibe
    // shows no one nearby).
    intro:
      "“i keep an eye on campus: what's on tonight, which clubs are meeting, who's here. a few quick things and it's yours.”",
    note: "about three minutes: your campus, your name, what you're into, a photo, then your clubs and people",
    cta: "Let's go →",
  },
  campus: {
    title: "which campus is yours?",
    ottoIu:
      "“your school email says IU. pick your campus. Indianapolis is shared with Purdue students.”",
    // Dec 9: Purdue students have Indianapolis only, already chosen.
    ottoPurdue:
      "“your school email says Purdue. your campus is Indianapolis, shared with IU students.”",
    note: "Your school email shows you're at {system}. You can move to another {system} campus later in Settings.",
    noteSingle: "Your school email shows you're at {system}.",
    fromEmailTag: "from your school email",
    notOpen: "not open yet",
    required: "Pick your campus to continue.",
    invalid: "Pick one of your university's campuses.",
    purdueLink: "Purdue student with an IU email? Verify your @purdue.edu instead",
    switchLabel: "Your @purdue.edu email",
    switchPlaceholder: "you@purdue.edu",
    switchSend: "Send code",
    switchSending: "Sending…",
    switchWrongDomain: "Use your @purdue.edu address.",
    switchSent: "Check your Purdue email for the code. Finish here before you tap Continue.",
    switchHaveCode: "I already have a code",
    switchHaveCodeNote: "Type the code you already have. This doesn't send a new email. Finish here before you tap Continue.",
    switchCodeLabel: "8-digit code",
    switchVerify: "Verify",
    switchVerifying: "Verifying…",
    switchDone: "Your Purdue email is verified.",
    switchCancel: "Never mind",
    continue: "Continue →",
    saving: "Saving…",
  },
  profile: {
    // Name and handle only on screen; the rest folds under `more`, closed
    // (PLAN.md beat 4). What is saved doesn't change.
    title: "what should your clubs call you?",
    sub: "“just a name and a handle. the rest can wait.”",
    more: "Add more about you (optional)",
    labels: {
      name: "Name (required)",
      handle: "Handle (required)",
      bio: "Bio (optional)",
      major: "Major (optional)",
      undecided: "Undecided",
      department: "Department / school (optional)",
      year: "Year (optional)",
      interests: "Interests & projects (optional)",
    },
    majorHintList: "From the {label} list, or type your own",
    majorHintFree: "Type your major",
    handleChecking: "checking…",
    handleAvailable: "✓ available",
    handleTaken: "✗ taken",
    handleReason: "✗ {reason}",
    handleFormat: "✗ 7–20 letters, numbers or _",
    handleUnchecked: "couldn't check. we'll check when you continue",
    errors: {
      nameRequired: "Add your name. It's how people recognize you.",
      handleRequired: "Pick a handle so friends can find you.",
      handleInvalid: "7–20 letters, numbers or _.",
      handleTaken: "That handle is taken. Try another.",
      handleReserved: "That handle is reserved.",
    },
    changeLater: "you can change anything later",
    continue: "Continue →",
    saving: "Saving…",
  },
  photo: {
    title: "put a face to the name",
    otto: "“people follow faces. add one now or later, your call.”",
    choose: "Choose a photo",
    skip: "Skip for now",
    uploading: "Uploading…",
    change: "Change photo",
    continue: "Continue →",
  },
  clubs: {
    // Clubs, not the feed (mentor feedback: club updates and events beat the feed).
    title: "find your clubs",
    sub: "Follow a club to get its updates and events. Join the ones that let you.",
    search: "Search clubs by name",
    sparse:
      "Clubs are just getting started at {campus}. Follow the ones you like to get their updates and events.",
    sparseNoCampus:
      "Clubs are just getting started here. Follow the ones you like to get their updates and events.",
    emptyTitle: "no clubs here yet",
    // Dec 9: Start a club works on the phone too (the Clubs tab).
    emptyBody:
      "“you could be the first. start one from the Clubs tab and it'll show up for everyone at {campus}.”",
    // Critic M7: the no-campus fallback, so nobody invents a literal later.
    emptyBodyNoCampus:
      "“you could be the first. start one from the Clubs tab and it'll show up for everyone here.”",
    loadFailed: "Couldn't load clubs.",
    continue: "Continue →",
    skipForNow: "Skip for now",
  },
  people: {
    title: "follow a few people",
    ottoShared:
      "“students at {campus}, IU and Purdue both. follow a few so you know who's here.”",
    ottoSingle: "“students at {campus}. follow a few so you know who's here.”",
    ottoNoCampus: "“students on vibe. follow a few so you know who's here.”",
    groupClubs: "From your clubs",
    groupCampus: "At {campus}",
    groupCampusFallback: "On your campus",
    groupMajor: "Same major",
    groupSystem: "Elsewhere at {system}",
    groupMore: "More people on Vibe",
    follow: "Follow",
    following: "Following ✓",
    sparse:
      "“it's early here. only a few people have joined so far. bring a friend and you'll have someone to follow.”",
    emptyTitle: "no one to follow yet",
    emptyBody: "“you're one of the first at {campus}. share vibe with a friend and they'll show up here.”",
    emptyBodyNoCampus: "“you're one of the first here. share vibe with a friend and they'll show up here.”",
    share: "Share Vibe",
    copied: "Link copied.",
    loadFailed: "Couldn't load people.",
    followFailed: "Couldn't follow this person.",
    unfollowFailed: "Couldn't unfollow this person.",
    personalEmail: "You can add a personal email later, in Settings. It's optional.",
    finish: "Finish →",
    finishing: "Saving…",
    finishFailed: "Couldn't finish setting up.",
    // Before the school email step (accounts that haven't confirmed one).
    continue: "Continue →",
  },
  // Dec 9 (Franky): required for new accounts, after the profile. The answers
  // are private: only the student sees them (users.interest_kinds, looking_for).
  into: {
    title: "what are you into?",
    sub: "“pick what fits. i'll use it to put the right clubs and events first. only you can see these.”",
    hereFor: "Here for",
    hereForHint: "pick at least one",
    kinds: "Clubs you'd try",
    kindsPick: "Pick at least one.",
    kindsMore: "Pick a few more if they fit. Three or more works best.",
    kindsGood: "Nice, that's plenty to start with.",
    missing: "Pick at least one in each group to continue.",
    saveFailed: "Couldn't save your picks.",
    continue: "Continue →",
    saving: "Saving…",
  },
  // Dec 9 (Franky): the last screen, only for an account whose school email
  // isn't confirmed. Dec 10 (Franky): sign-up already sent a code to the
  // address typed there, so when that send is on record the screen only asks
  // for the code (`ask*`), with the address shown, and "Haven't got it?
  // Continue" finishes like Skip. With nothing on record it asks for the
  // address as before. (This replaces the Dec 1 rule that nothing is filled
  // in.) The Junk help is src/lib/auth/junk-help.ts, word for word, never
  // copied here.
  schoolEmail: {
    title: "confirm your school email",
    sub: "“it puts the check on your profile, and you'll need it to run a club.”",
    label: "Your school email",
    placeholder: "you@iu.edu",
    placeholderPurdue: "you@purdue.edu",
    notSchool: "Use your school email.",
    send: "Send my code",
    sending: "Sending…",
    sendFailed: "Couldn't send the code.",
    sent: "We sent a code to your school email. Type it below.",
    haveCodeNote: "Type the code you already have. This doesn't send a new email.",
    haveCode: "I already have a code",
    codeLabel: "8-digit code",
    confirm: "Confirm",
    confirming: "Confirming…",
    confirmFailed: "Couldn't check that code.",
    resend: "Send a new code",
    resendIn: "Send a new code in {n}s",
    different: "Use a different email",
    skip: "Haven't got it? Skip for now",
    // When no code went out (the send failed, the address was refused) or the
    // student said they already have one: no "Haven't got it?".
    skipNoCode: "Skip for now",
    later: "You can confirm it later in Settings.",
    done: "Your school email is confirmed.",
    // Dec 10: the code went out at sign-up.
    askTitle: "did you get your code?",
    askSub: "“it went to your school email when you signed up. type it here and you're all set.”",
    askSentTo: "We sent a code to",
    askContinue: "Haven't got it? Continue",
  },
  skip: {
    title: "Skip the rest?",
    bodySaved:
      "Everything you've added so far is saved. You can finish your profile any time from your profile page.",
    bodyIdentity: "Add a name and handle first. It's how people find you.",
    keepGoing: "Keep going",
    skipAnyway: "Skip anyway",
    skipping: "Skipping…",
    saveAndSkip: "Save & skip",
    saving: "Saving…",
    failed: "Couldn't skip onboarding.",
  },
} as const);

/**
 * Fills every `{campus}` in `t` with `campus`, in one pass (a campus name is
 * never re-scanned, and a `$` in it is literal). A null or blank campus
 * returns `fallback` untouched: callers pass the matching `…NoCampus` string,
 * so a student with no campus never reads "at ." or "at {campus}".
 */
export function fillCampus(t: string, campus: string | null, fallback: string): string {
  const name = typeof campus === "string" ? campus.trim() : "";
  if (!name) return fallback;
  return t.replace(/\{campus\}/g, () => name);
}
