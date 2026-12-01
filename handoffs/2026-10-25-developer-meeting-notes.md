# Meeting with [volunteer developer], Sun Oct 25, 2026: notes

Franky's notes. [volunteer developer] offered to build a first Otto chatbot and the feed's ranking.
"Auto" in the notes is **Otto**.

## What it changes (Oct 28 reading, a recommendation for each)

- **The GitHub repo is public, and Franky chose to keep it that way.** Write handoffs and commits for the
  public: no secrets, codes, people's details or private links in git.
- **Sign-up has two problems to fix.**
  - The verification code can be slow or land in Junk. Still open; the
    shared code (below) skips only the invite email, not this one. Recommendation: tell every new person "check
    Junk" until Resend's paid plan and a sender reputation fix it; a mail-delivery look after launch.
  - "The access code expired" may not mean it expired. A new code replaces the old one, so if someone gets two
    access-code emails, the first one's code stops working. Fix: after the freeze, say in the email and in the
    refusal message, "if we sent you more than one code, use the newest".
  - The master code Franky planned in the call: **done Oct 26** (`handoffs/2026-10-26-shared-access-code.md`; 25
    school-email places until Oct 31 midnight).
- **Otto as an AI agent ("Auto" in the notes).** [volunteer developer] researches open-source models and demos a chatbot on Nov 1;
  first small jobs (reminders, scheduling), later "make an event for my club at 8". [IU mentor] and [founder mentor] both said to prove
  the core (events, club updates) first, so nothing ships before the 30-day retention read (~Nov 30); a side prototype
  from a volunteer costs Franky nothing. Rules for it: build on the local stack's sample data, never production; no
  real person's data reaches any model until the Privacy Policy names the model company and what it sees (today it
  names Claude only as the coding assistant). On the model: at ~20 users cost is near zero either way; for actions
  that touch calendars and events, hosted models call tools far more reliably than small open-source ones.
- **The feed.** It already does more than the notes say. `scoreFeedRow` (`src/lib/iu/community-scope.ts`): likes +
  2 × reposts + comments, fading with age; people and clubs you follow ×1.6; your home campus ×1.35; +3 for each
  repost by someone you're connected to. `/api/feed?sort=recent` is a newest-first mode. Missing: a "following only"
  mode, saves as a signal, and the deep-scroll fallback. So the 1-2 page spec is mostly those three plus weights.
  [IU mentor] and [founder mentor] both said the feed isn't the core. Recommendation: Franky writes the spec in week 1 after launch;
  [volunteer developer] builds "following only" first.
- **Working on the code.** [volunteer developer] (and the two developers if they come) work on the code and the local stack only:
  no production database, Vercel or Supabase keys. The Privacy Policy says one person can see people's data; that
  stays true only while it stays that way. If anyone gets production access, the policy changes the same day. No
  equity language anywhere (standing rule).
- **A security reviewer from Purdue's cybersecurity program:** matches the plan for a live test before the store
  apps. Recommendation: after launch, with a written scope (read-only, no live attacks on production without Franky).
- **Slack:** Franky sends the invite.
- Small corrections to the notes' stack: the site runs on Vercel (Cloudflare does the human check and photo storage);
  the front end is Next.js (React).

## Action items and where they stand (Oct 28)
| Item | Who | Status |
|---|---|---|
| Feed spec, 1-2 pages | Franky | Open; recommend week 1 after launch |
| Repo access and Slack invite for [volunteer developer] | Franky | Repo public by choice; Slack invite not sent |
| Verification email speed | Franky | Open (Junk) |
| Master access code | Franky | Done Oct 26 |
| Open-source model research, Otto chatbot demo | [volunteer developer] | Due Sun Nov 1 |
| Purdue cybersecurity reviewer | Franky | Open |

## Franky's notes, as sent

**Vibe Platform and Tech Stack**

* Vibe: campus social app for IU/Purdue, branded as ConnectVibe (LLC)
   * Lets students find clubs, events, and each other via school email
   * LLC formed
* Current stack:
   * Frontend: React
   * Backend/DB: Supabase
   * Domain/hosting: Cloudflare
   * Email: Resend
   * LLM dev: Claude Max Pro ($200/month)
   * Code: private GitHub repo (made public during call for [volunteer developer]'s access)
   * Docs: Obsidian vault for session files and handoffs
* Early testing so far, mostly with friends

**Auto (AI Agent) and Feed Algorithm**

* Auto: planned AI agent feature within Vibe
   * Near-term scope: simple agentic tasks (calendar reminders, scheduling)
   * Stretch goal: full event creation via natural language ("make an event for my club at X time")
   * Agreed to start small and expand based on traction
   * Model options: open-source (lighter, cheaper) vs. OpenAI/Anthropic APIs (more capable, costlier)
   * [volunteer developer] to research best open-source LLM this week; aims to demo a working chatbot by next meeting
   * Needs GitHub/codebase access to understand backend and API connections before integrating
* Feed algorithm: currently surfaces posts by most likes and reposts
   * Franky wants a dynamic, refreshing feed (Twitter-style, not static top-posts)
   * Reposts from connections should carry more weight than reposts from strangers
   * Two modes: "everyone" (default) and "following only"
   * [volunteer developer] can build this; needs a 1-2 page spec from Franky defining priorities and logic

**Onboarding Issues and Next Steps**

* Two onboarding bugs to fix:
   * Email verification code slow to arrive (can land in spam/junk)
   * An access code can stop working before it's used; a club invite link is a workaround
   * Fix: Franky plans to create a master access code for waitlist approvals
* Cybersecurity review: search Purdue's cybersecurity program
* Two full-stack developers may reach out to Franky
* Slack workspace exists; Franky sends the invite
* Next meeting: after the launch

**Next Steps**

* Write 1-2 page feed algorithm spec (Franky). Define post-ranking priorities: connection-weighted reposts, likes,
  comments, saves, and relevance fallback for deep scrolling.
* Share GitHub repo and Slack invite with [volunteer developer] (Franky). Repo is now public; Slack invite still to be sent.
* Fix verification email speed and build master access code (Franky). Slow delivery and expiry caused onboarding
  failure; master code simplifies waitlist approvals.
* Research open-source LLMs and prototype Auto chatbot ([volunteer developer]). Target a lightweight, operable demo for the next
  meeting on 1st November.
* Search Purdue's cybersecurity program for a reviewer (Franky). Purdue has a strong program.

Transcript: in Granola (Franky's account; the share link is kept out of this public repo).
