/**
 * Every new screen word of "By request" events, invited clubs and who came
 * this term (Dec 11, 2026; design section 4). One module so the composer,
 * the event card and sheet, the officers' Requests list, the routes'
 * refusal sentences and the notices read the same words.
 *
 * Pure: no imports, so `node --test` loads it from any test, and route
 * files and client components alike may import it.
 *
 * Banned on screen (checked by hand and by the legal tests): org, orgs,
 * Organization, Create (for a club), Publish, attendees, verified org.
 */
export const REQUEST_COPY = {
  // modes and chips
  chip: "By request", invitedChip: "Invited clubs", yourClubInvited: "Your club is invited",
  // asker
  ask: "Ask to go", asking: "Asking…", requested: "Requested", declined: "Not this time", youreIn: "You're in.",
  askLine: "The club's officers see your name and approve each request.",
  requestedLine: "Vibe tells you if the club approves it.",
  declinedLine: "The club didn't approve this one.",
  withdrawTitle: "Take back your request?", withdrawBody: "The club's officers won't see it anymore.",
  withdrawYes: "Take it back", withdrawNo: "Keep it", withdrawnToast: "Request taken back.",
  askedToast: "Asked. Vibe tells you if you're in.",
  askFailed: "Couldn't send your request.", withdrawFailed: "Couldn't take back your request.",
  // officers
  sheetTitle: "Requests.", onlyOfficers: "Only officers see this list.",
  waiting: "Waiting", notApproved: "Not approved", showNotApproved: (n: number) => `Show not approved (${n})`,
  approve: "Approve", decline: "Decline", empty: "Nobody's waiting.",
  approvedToast: (name: string) => `${name} is going.`, declinedToast: "Declined. They don't get a notice.",
  askingLine: (n: number) => (n === 1 ? "1 asking to go" : `${n} asking to go`),
  menuItem: "Requests", menuItemCount: (n: number) => `Requests (${n})`,
  loadFailed: "Couldn't load requests.", answerFailed: "Couldn't answer that request.",
  toolsSub: "Join requests and requests to go", toolsJoinGroup: "Join requests", toolsAskGroup: "Asking to go",
  // composer
  whoCanSee: "Who can see it", everyone: "Everyone", members: "Members only", invited: "Clubs you invite",
  invitedHint: (club: string) => `Only members of ${club} and the clubs you invite see it.`,
  inviteLabel: "Invite clubs", searchPlaceholder: "Search clubs on your campus", inviteButton: "Invite",
  removeChip: (name: string) => `Remove ${name}`, inviteMax: "Up to 10 clubs.", pickOne: "Pick at least one club.",
  noMatches: "No clubs on your campus match that.",
  byRequest: "By request",
  byRequestHint: (club: string) => `People tap Ask to go, and an officer approves each one. Members of ${club} can just go.`,
  byRequestMembersOnly: "Members only events don't need it: only members can go.",
  flipToRequest: "People already going stay going.",
  flipToOpen: "Everyone waiting becomes Going and gets a notice.",
  invitedFlip: "RSVPs and requests from people outside these clubs come off.",
  moreHint: "Picture, who can see it, by request",
  whoHearsInvited: "Its members and the invited clubs' members get a notice.",
  // server refusals (route `message`)
  unavailable: "You can't go to this club's events right now.",
  askFirst: "This event is by request. Tap Ask to go.",
  notNeeded: "You don't need to ask. Tap Going.",
  declinedRefusal: "The club didn't approve your request for this event.",
  ended: "This event has ended.", officersOnly: "Only the club's officers see requests.",
  approveUnavailable: "This person can't go to this event now.", notPending: "That request was already answered.",
  requestGone: "That request isn't there anymore.",
  invalidAdmission: "By request works when everyone or invited clubs can see the event.",
  invalidInvited: "Pick 1 to 10 clubs on your campus.", invitedUnavailable: "One of those clubs can't be invited.",
  // check-in (CHECKIN_ERRORS gets these two)
  checkinUnavailable: "You can't check in at this club's events right now.",
  checkinAskFirst: "This event is by request. Ask to go, and an officer can let you in.",
  // notices
  noticeAskTitle: "New requests to go", noticeAskDesk: (title: string) => `New requests to go to ${title}`,
  noticeApprovedTitle: "You're in",
  noticeApprovedNamed: (club: string, title: string) => `${club} approved your request to go to ${title}.`,
  noticeApprovedGeneric: (title: string) => `Your request to go to ${title} was approved.`,
  // who came this term (call 14)
  pastTermSub: (date: string) => `This term, since ${date}`, deletedChip: "Deleted", latest200: "Showing the latest 200.",
  deleteEndedTitle: "Delete this event?",
  deleteEndedBody: "It comes off Vibe for everyone, and its chat is deleted. Who came stays in Past events for the club's officers.",
  deleteEndedToast: "Deleted. Who came is still in Past events.",
  cancelWithCheckinsLine: "Who checked in stays in Past events.",
} as const;
