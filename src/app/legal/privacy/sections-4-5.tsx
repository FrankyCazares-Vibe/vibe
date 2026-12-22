import { LegalP, LegalTable, LegalUL } from "@/components/legal/LegalLayout";

import { Sec, SectionH2 } from "./parts";
import { Sections5aTo5d } from "./sections-4-5-a";
import { Section5e } from "./sections-4-5-b";
import { Sections5fTo5g } from "./sections-4-5-c";
import { Section5h } from "./sections-4-5-d";
import { Section5i } from "./sections-4-5-e";

/** Privacy Policy sections 4 and 5. The wording is privacy-policy-final.md's:
 *  do not reword it here. Section 5's sub-sections 5a to 5i sit in the
 *  sections-4-5-*.tsx files next to this one. */
export function Sections4To5() {
  return (
    <>
      <SectionH2 n={4} />
      <LegalP>
        We use your information to run Vibe. That includes For you and the
        people, clubs and events we suggest to you. These are based on your
        clubs, who and what you follow, your campus, your major and the kinds
        of clubs you picked. A suggestion can say it fits a kind you picked. Only you see that. We use it to keep accounts secure, to review reports and act on them, to
        fix bugs, and to answer you. We also count things, so we can see in
        totals how Vibe is used.
      </LegalP>
      <LegalP>
        <strong>Emails.</strong> The automatic emails Vibe sends you are these
        eleven: to confirm your account, reset your password, tell you which
        email your account signs in with, verify your school email, confirm a
        personal email you add, check once a year that you still have your
        school inbox, confirm your waitlist spot, send your access code, and
        three that tell you someone asked Supabase, the company that runs our
        sign-in, to reset your password, to send you a sign-in link, or to make
        your email the sign-in email of an account. The third one can be sent
        when someone types your school email or your personal email into the
        Forgot password form and your account signs in with a different email.
        An account with a sign-in ID is never sent it: its reset goes to that
        email instead (<Sec to="3a">section 3a</Sec>). The third one goes only
        to the address that was typed, at most once per calendar
        day for that address. It shows the first character of your sign-in email
        and the part after the @ (for example g•••@gmail.com). The screen shows
        the same sentence whether or not the address belongs to an account. An
        account that is suspended or banned is not sent it. The last three are
        sent when someone asks Supabase directly, not through Vibe. Vibe itself
        never asks for any of them: the second email above is how Vibe resets a
        password, and to change a sign-in email you write to us
        (<Sec to="9">section 9</Sec>). The one about changing a sign-in email
        goes to both emails, the one asked for and the sign-in email of the
        account that asked. It names the email asked for. A person on the
        Vibe team may also write to you. They may answer you, write about a
        report, your account or a club you run, or tell you something you need
        to know. Examples are a security problem or a change to this policy.
        Vibe sends no bulk marketing email, and no other email about activity on
        your account.
      </LegalP>
      <LegalP>
        <strong>What we do not do.</strong> We do not:
      </LegalP>
      <LegalUL bullets>
        <li>sell your personal information to anyone;</li>
        <li>share it with advertisers;</li>
        <li>give it to other companies for their own marketing;</li>
        <li>
          give it to companies that buy and sell personal information (data
          brokers);
        </li>
        <li>
          use it to train AI models ourselves. <Sec to="6">Section 6</Sec> says
          what our AI coding assistant may see. We have not yet confirmed
          whether the company that makes it may use what it is shown to improve
          its AI models;
        </li>
        <li>track you across other companies&apos; apps or websites.</li>
      </LegalUL>
      <LegalP>
        One paid feature lets a person see who looked at them. With Vibe+, they
        see the names of the signed-in people who viewed their profile and
        posts. A club&apos;s posts never show names: the club&apos;s owner
        and officers see only the total. Vibe+ is not on sale yet.{" "}
        <Sec to="5d">Section 5d</Sec> says how
        an account can have it today.
      </LegalP>
      <LegalP>
        <strong>Our marketing.</strong> We do not use your name, photo or posts
        in our marketing unless you say yes first. The film on our front page
        was recorded on a test copy of Vibe with made-up accounts. The real
        people in it are the three cofounders and friends in a cofounder&apos;s
        own photos, and they agreed to appear.
      </LegalP>

      <SectionH2 n={5} />
      <LegalTable
        head={["What", "Who can see it"]}
        rows={[
          [
            "Your profile, and posts you made as yourself",
            "Anyone on the internet, signed in or not",
          ],
          [
            "The clubs you are in, each with your title and the month you joined it on Vibe",
            "Anyone on the internet, unless you hide that club or its title",
          ],
          [
            "A club's page and its 12 newest posts, shown as the club's",
            "Anyone on the internet",
          ],
          ["Your comments and reposts", "Any signed-in account"],
          ["The people you follow and who follows you", "Any signed-in account"],
          ["Like, view and save totals on a post", "Any signed-in account"],
          ["Who liked a post", "Only the post's author"],
          ["Who saved a post", "No other user"],
          [
            "Who viewed a profile or post",
            "Any signed-in account sees the total. The names go only to the person viewed, and only with Vibe+. A club's posts never show names: the club's owner and officers see only the total",
          ],
          [
            "Your résumé",
            <>
              No one for now: résumés are switched off (
              <Sec to="5c">section 5c</Sec>)
            </>,
          ],
          ["Your messages", "Everyone in that chat, including people added later"],
          [
            "The posts on a club's Board",
            <>
              The club&apos;s members. Also its followers, verified or not,
              unless the club turned that off. Followers do not see the replies
              (<Sec to="5e">section 5e</Sec>)
            </>,
          ],
          [
            "A club's member list",
            "The club's members. For a club that anyone can join, any signed-in account also sees on the Map the members who show that club on their profile",
          ],
          [
            "A club's Club log: what its owner and officers did with the club, and which of them did it",
            "The club's current owner and officers",
          ],
          [
            "A club's follower list, who RSVP'd to its events, who asked to go to its By request events and who checked in at them",
            "The club's owner and officers. They also see how many of the club's events each member checked in at this term, and you see your own. The people in an event's chat also see who is in it, and the first few who marked Going (up to 8). People you follow each other with see your name and profile photo on events you mark Going, only if you turn on \u201cShow friends when I'm going\u201d (off until you do)",
          ],
          [
            "Club events, with Going and Interested totals",
            "Any signed-in account, except an event its club marks \u201cMembers only\u201d, which only the club's members see, or shows only to clubs it invites, which only the members of those clubs and of the club see. An event the club deleted after it ended, or after people checked in, only its owner and officers see",
          ],
          [
            "Your request to go to a By request event",
            "You, and the club's owner and officers. Nobody else sees who asked or how many did",
          ],
          [
            "Which clubs an event invites",
            "The club's owner and officers. A member of an invited club sees that their club is invited",
          ],
          [
            "An update a club sends about an event",
            "The people who said Going, and the club's owner and officers. It shows the club, not who sent it. The club's owner and officers can see who sent it, in the Club log",
          ],
          [
            "An offer to hand over a club",
            "The club's owner and the officer who was asked. Once someone takes over, the Club log shows it",
          ],
          [
            "How many people checked in at an event",
            "Any signed-in account that can see the event, once at least 5 have checked in. The club's owner and officers see the exact number. So does anyone who can see the check-in screen at the door",
          ],
          [
            "Drafts, saved posts, your mute list, your personal calendar, the clubs you hid from your profile and your list of the clubs you follow",
            "Only you. A club's owner and officers still see that you follow it",
          ],
          [
            "Your sign-in email or sign-in ID, school email, personal email, and any school email typed at the quick sign-up",
            <>
              Only you, except your starter name (
              <Sec to="3a">section 3a</Sec>). A short form of your sign-in
              email can be emailed to your own school or personal inbox (
              <Sec to="4">section 4</Sec>)
            </>,
          ],
        ]}
      />
      <LegalP>
        The Vibe team and the cofounder with direct access can see more than
        this table shows. <Sec to="1">Sections 1</Sec> and{" "}
        <Sec to="5h">5h</Sec> say what.
      </LegalP>

      <Sections5aTo5d />
      <Section5e />
      <Sections5fTo5g />
      <Section5h />
      <Section5i />
    </>
  );
}
