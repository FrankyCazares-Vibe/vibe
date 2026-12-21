import { LegalP, LegalTable } from "@/components/legal/LegalLayout";

import { PageLink, Sec, SectionH2 } from "./parts";
import { CompanyList } from "./sections-6-8-companies";
import { DeleteOneThing, NotDeletedYet } from "./sections-6-8-delete";

/** Privacy Policy sections 6 to 8. The wording is privacy-policy-final.md's:
 *  do not reword it here. The company list (section 6) and the two delete
 *  lists (section 8) sit in sibling files, sections-6-8-*.tsx. */
export function Sections6To8() {
  return (
    <>
      <SectionH2 n={6} />
      <LegalP>
        These outside companies hold your information or are contacted by your
        device. We use them to run Vibe. Each works under its own published
        terms and privacy policy. We have given none of them permission to sell
        your information or to use it for advertising. Vibe uses no advertising
        company. Each company your browser contacts sees your IP address and
        browser.
      </LegalP>
      <CompanyList />
      <LegalP>
        Not in use today: Stripe, and Firebase for app notifications (
        <Sec to="3f">section 3f</Sec>). Apple and Google will join this list as
        app stores when the apps are published (
        <Sec to="3h">section 3h</Sec>).
      </LegalP>
      <LegalP>
        These companies use providers of their own. Supabase and Resend, for
        example, run on Amazon&apos;s servers.
      </LegalP>
      <LegalP>
        <strong>Where.</strong> Our database and the files Supabase stores are
        in the United States (Ohio). We have not confirmed where each of the
        other companies keeps what it holds. Cloudflare, Vercel and Google also
        use servers around the world to deliver files quickly. Ask and we will
        tell you what we know.
      </LegalP>

      <SectionH2 n={7} />
      <LegalP>
        <strong>Cookies.</strong> Vibe sets two kinds of cookies, and both are
        strictly necessary (Vibe can&apos;t work safely without them). The
        first kind keeps you signed in. Our sign-in software, which is made by
        Supabase, sets these cookies on connectvibe.app. They last up to 400
        days and are refreshed as you use Vibe. The second kind is one security
        cookie, named vibe_known_device. Vibe sets it after you log in through
        Vibe&apos;s own sign-in with your @username or an email you&apos;ve
        confirmed, and when you make an account with the quick sign-up. It
        lasts 90 days. It holds a value our servers sign, so it can&apos;t be
        changed or made up. The value names nobody, and it stops working when
        your password changes. It lets that browser sign in to your account
        even while we are slowing down wrong passwords tried from somewhere
        else (<Sec to="3d">section 3d</Sec>). A browser holds one at a time, so
        when another account gets one there, it replaces yours. Not every email
        log-in sets it. Some accounts, such as those made the older way, sign
        in with their own email (<Sec to="3a">section 3a</Sec>). Logging in
        with that email goes straight to Supabase&apos;s sign-in software and
        sets no security cookie. Signing out does not remove the security
        cookie. It goes when its 90 days end, or when you clear your browser
        data for Vibe. There are no advertising or tracking cookies. A short notice on the signed-out pages of the website says
        so. When you close it, your browser remembers that, so it is not shown
        again. Nothing about that is sent to us.
      </LegalP>
      <LegalP>
        <strong>Kept in your browser.</strong> To load faster, Vibe keeps
        copies of some of your own information in your browser, such as your
        profile card, your own posts, follow list, recent searches and which of
        the clubs you run your Profile tab shows. They are cleared when you sign out or delete your account in that browser, and
        stay in your other browsers until you sign out there. Your theme, the
        email you just signed up with, the note that you closed the cookie
        notice and a few similar notes can stay until you clear your browser
        data for Vibe. While a screen waits for the code that confirms a new
        account or adds a school email, that browser tab also keeps the email
        address and any digits of the code you have typed, so they are still
        there if the page reloads. They are
        removed when the code works or when you go back to change the address,
        and your browser normally clears them when the tab closes. Vibe stops
        using them an hour after they last change, or after 6 hours on a
        screen that adds a school email to your account. Your password is never
        kept there. Cloudflare&apos;s check that you are a person may keep its own data in your browser, inside its box and
        under Cloudflare&apos;s own address. Vibe cannot read it. The check
        sets no cookie under connectvibe.app.
      </LegalP>
      <LegalP>
        <strong>Sign out.</strong> Signing out in{" "}
        <PageLink href="/settings">Settings</PageLink> signs your account out
        on every device. Another device can stay signed in for about an hour
        more.
      </LegalP>
      <LegalP>
        <strong>Do Not Track.</strong> Vibe does not follow you from site to
        site. So it works the same whether or not your browser sends a
        &ldquo;Do Not Track&rdquo; or &ldquo;Global Privacy Control&rdquo;
        signal. We have put no advertising software in Vibe, and nothing that
        follows you to other sites. The companies in{" "}
        <Sec to="6">section 6</Sec> do see your IP address and browser when your
        device contacts them.
      </LegalP>

      <SectionH2 n={8} />
      <LegalP>
        The two words again: <strong>deleted</strong> means gone from
        Vibe&apos;s systems. <strong>Removed</strong> means hidden by the Vibe
        team or by a club, and still stored.
      </LegalP>
      <LegalP>
        Vibe does not delete things just because they are old. They stay until
        you, a club or we delete them. Six things are deleted on a schedule
        today: waitlist entries and any place on a club&apos;s link that was
        never tied to an account (<Sec to="11">section 11</Sec>), the abuse
        counts, within three days (<Sec to="3d">section 3d</Sec>), a declined
        message request, 30 days after the decline (
        <Sec to="5e">section 5e</Sec>), a line in a club&apos;s Club log, a
        year after it was written (<Sec to="5f">section 5f</Sec>), and a hold
        on an old @username, once
        its 90 days end (<Sec to="9">section 9</Sec>). The page-open
        tally and the use totals (<Sec to="3d">section 3d</Sec>) are not
        deleted either, and deleting an account does not take anything out of
        them. They hold day and week totals, with no account in them.
      </LegalP>
      <LegalTable
        head={["What", "Kept until"]}
        rows={[
          [
            "Who viewed a profile or post",
            "Either account or the post is deleted",
          ],
          [
            "A message request",
            "The person asked accepts, replies or starts a direct chat with the sender, or the chat or either account is deleted. A decline is kept 30 days",
          ],
          [
            "Messages",
            "The sender deletes the message (a \u201cMessage deleted\u201d note stays in its place) or their account. In club rooms, also when the room, the event or the club is deleted, or the account that wrote the Board post above it",
          ],
          [
            "A pin on a message",
            "Someone in the chat unpins it, the message is deleted, or the Vibe team removes the message",
          ],
          [
            "An event's chat",
            "Deleted with the event, or when the club deletes the event after it ends or after people checked in (the event itself is then hidden, not deleted). It closes to new messages 7 days after the event ends",
          ],
          [
            "RSVPs",
            "You take yours back, or the event, the club or your account is deleted. For an upcoming event, also when the club takes you out, when you leave the club and the event is marked \u201cMembers only\u201d, or when the club marks it \u201cMembers only\u201d while you are not a member; also when one of its owner or officers blocks you, or, for an event shown only to clubs it invites, when you are no longer in the club or any of those clubs (you leave or are taken out of one, or the club changes the list). An event the club deletes after it ends, or after people checked in, keeps its RSVPs",
          ],
          [
            "Your \u201cShow friends when I'm going\u201d switch",
            "You change it, or your account is deleted",
          ],
          [
            "Requests to go",
            "You take yours back while it waits, or the event, the club or your account is deleted, or the club deletes the event after it ends or after people checked in. Otherwise an approval or a decline is kept, also after the event ends: an approval keeps you Going, a decline means you cannot ask again for that event. If you were already going when the club made the event By request, or when you left the club, Vibe stores an approval for you so you stay Going. If the club stops making the event By request, a waiting request becomes Going if you can still go, and the rest are deleted. For an upcoming event, also when the club takes you out, when one of its owner or officers blocks you, or, for an event shown only to clubs it invites, when you are no longer in the club or any of those clubs",
          ],
          [
            "The clubs an event invites",
            "An owner or officer takes a club off the list, or the event or the club is deleted",
          ],
          [
            "Event check-ins",
            "You remove yours, the club's owner or an officer takes it off or clears the event's check-ins, or the club, your account or the account that made the event is deleted. When the club deletes an event after it ends, or after people checked in, the event is hidden and keeps its check-ins. Leaving the club, or being taken out of it, does not remove them. Nor does a block",
          ],
          [
            "Events",
            "An owner or officer cancels the event before it ends and before anyone checked in, or the club or the account that made it is deleted. An event the club deletes after it ends, or after people checked in, is hidden instead: only the club's current owner and officers still see it, in who came, and you still see your own check-in at it in Settings. It stays until the club or the account that made it is deleted",
          ],
          [
            "An update about an event",
            "Deleted with the event, or when the club deletes the event after it ends or after people checked in. One that was removed is hidden from everyone and kept until then. If the account that sent it is deleted, the update stays, with the sender's name taken off. If the event was reported, the report keeps its copy",
          ],
          [
            "An offer to hand over a club",
            "The officer answers it, the owner calls it off or makes a new one in its place, either person leaves the club or changes role, the Vibe team hides the club, or the club or either account is deleted. It stops working after 7 days, but nothing deletes it on that day",
          ],
          [
            "Join requests and invites",
            "The club or your account is deleted",
          ],
          [
            "A title a club gave you",
            "An owner or officer changes or removes it, you leave or are taken out of the club, or the club or your account is deleted",
          ],
          [
            "A mute on a club's posts",
            "You unmute it, or the club or your account is deleted",
          ],
          [
            "A club removing you as a follower",
            "You join the club, or the club or your account is deleted",
          ],
          [
            "A line in a club's Club log",
            "A year after it was written, or the club is deleted. Deleting your account does not delete your lines: they read \u201cA former officer\u201d",
          ],
        ]}
      />
      <DeleteOneThing />
      <NotDeletedYet />
      <LegalP>
        <strong>Backups.</strong> We keep no database backups, and our plan
        with Supabase, our database company, includes none. So we cannot bring
        back something you delete by mistake. And if the database were ever
        lost or damaged, we could not restore it: accounts, posts and messages
        would be gone. We cannot speak for short-lived copies our providers may
        keep inside their own systems.
      </LegalP>
    </>
  );
}
