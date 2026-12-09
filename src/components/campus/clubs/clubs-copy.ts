/**
 * Every word on the Clubs tab, direction D (Dec 8 2026). Build spec: the
 * clubs-tab SPEC.md ("Product behaviour").
 *
 * One place for the words, so a scan of this file is the word check: the
 * tab's banned words appear nowhere here, not even in comments. Sentence
 * case, headings end in a period, no exclamation marks, counts " · N".
 * The invite row's "Invited by … · Expires …" line is join-copy's
 * `inviteSubText` (one sentence, one owner); the Follow / Join / Request
 * labels are OrgJoinControl's.
 *
 * Pure: no imports, no React.
 */
export const CLUBS_COPY = {
  /** The tab's name, phone and computer. */
  tab: "Clubs",

  // The switch.
  forYou: "For you",
  /** The switch's right half and the end button. N hides while it isn't known yet. */
  allClubs: (n: number | null): string => (n === null ? "All clubs" : `All clubs · ${n}`),
  switchLabel: "How to see clubs",

  // For you, in order.
  invited: "You're invited.",
  yourClubs: "Your clubs.",
  /** Phone, no clubs yet: the one line before the Start a club tile. */
  yourClubsEmpty: "Join or follow a club and it sits here.",
  startClub: "Start a club",

  walkIn: "Walk in this week.",
  /** At the heading's right: "3 by Mon 14" (the window's last day, campus time). */
  walkInCount: (n: number, lastShort: string): string => `${n} by ${lastShort}`,
  walkInSub: "Anyone can come. From clubs you don't follow.",
  walkInNone: (lastShort: string): string => `Nothing to walk into by ${lastShort} yet.`,
  /** The quiet button under the first rows: "4 more this week". */
  walkInMore: (n: number): string => `${n} more this week`,
  /** The viewer's own follows couldn't be read, so no list can be honest. */
  walkInFailed: "Couldn't check which clubs you follow.",
  /** A weekly meeting row's title. */
  weeklyMeeting: "Weekly meeting",
  /** Read with a meeting row: "Chess Club, weekly meeting, Thu 10 · 7 PM · the Lantern Room". */
  meetingSpoken: (club: string, meta: string): string => `${club}, weekly meeting, ${meta}`,

  endLine: "That's your week.",

  // All clubs.
  /** The search field's placeholder and name: "Search 42 clubs". */
  search: (n: number | null): string => (n === null ? "Search clubs" : `Search ${n} ${n === 1 ? "club" : "clubs"}`),
  searchClear: "Clear search",
  chips: {
    label: "Show clubs",
    all: "All",
    onThisWeek: "On this week",
    open: "Open to join",
  },
  /** The letter index down the right edge. */
  letterIndex: "Jump to a letter",
  /** Under the computer list, once. */
  joinAlsoFollows: "Asking to join also follows the club.",
  /** The list's end: "That's all 42 clubs at Indianapolis." */
  allEnd: (n: number, campus: string | null): string =>
    campus ? `That's all ${n} ${n === 1 ? "club" : "clubs"} at ${campus}.` : `That's all ${n} ${n === 1 ? "club" : "clubs"}.`,
  dontSeeYours: "Don't see yours?",

  // A row's one meta line.
  /** "Meets Thu 7 PM", or the club's own words: "Meets Thursdays after class". */
  meets: (when: string): string => `Meets ${when}`,
  policy: {
    open: "Open to join",
    request: "By request",
    invite: "Invite only",
  },
  audience: {
    iu: "IU only",
    purdue: "Purdue only",
  },
  /** Members, only from 5 up (the route's floor): "34 members". */
  members: (n: number): string => `${n} ${n === 1 ? "member" : "members"}`,

  // Empty and failed.
  /** The query is the student's own words, quoted back. */
  noMatch: (q: string): string => `No clubs match “${q}”.`,
  noneOnThisWeek: "No clubs on this week yet.",
  noneOpen: "No open clubs here yet.",
  noneHere: "No clubs here yet.",
  loadFailed: "Couldn't load clubs.",
  /** A skeleton's spoken name. */
  loading: "Loading clubs",
  invitesFailed: "Couldn't load your invites.",
  followingFailed: "Couldn't load the clubs you follow.",

  // Words the pure modules join.
  /** Between a row's meta parts and a walk-in row's day, time and place. */
  sep: " · ",
  /** The letter heading for names that don't start with a letter. */
  otherLetter: "#",
} as const;

export type ClubsCopy = typeof CLUBS_COPY;
