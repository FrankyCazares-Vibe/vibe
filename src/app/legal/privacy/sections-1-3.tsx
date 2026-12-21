import { LegalP, LegalUL } from "@/components/legal/LegalLayout";

import { PageLink, Sec, SectionH2, SubH3 } from "./parts";
import { Section3d } from "./sections-1-3-b";
import { Sections3eTo3h } from "./sections-1-3-c";

/** Privacy Policy sections 1 to 3. The wording is privacy-policy-final.md's
 *  (see page.tsx): do not reword it here. Section 3d is in sections-1-3-b.tsx
 *  and 3e to 3h in sections-1-3-c.tsx, to keep each file short. */
export function Sections1To3() {
  return (
    <>
      <SectionH2 n={1} />
      <LegalP>
        Vibe is built and run by the three cofounders of CONNECTVIBE. LLC. This
        policy calls them &ldquo;the Vibe team&rdquo; when they moderate.{" "}
        <strong>All three moderate Vibe.</strong> Their admin tools show them:
      </LegalP>
      <LegalUL bullets>
        <li>
          every report, with the reporter&apos;s words and handle (their @name)
          and a copy of what was reported;
        </li>
        <li>
          for any account: handle, name, verified or not, join date, any
          suspension or ban with its reason and private note, and the
          moderation actions about it;
        </li>
        <li>every club and its posts, hidden ones included;</li>
        <li>
          the photos an account, club or group chat shows. For two minutes at a
          time they can also open a photo that was removed, including the photo
          or video of a removed post;
        </li>
        <li>
          totals of how Vibe is used, such as sign-ups, posts and chat messages
          per day. The totals do not say who did what, but on a quiet day a
          daily total can come from one person;
        </li>
        <li>
          the waitlist (<Sec to="11">section 11</Sec>).
        </li>
      </LegalUL>
      <LegalP>
        In the app itself, they can also see the events a club marks
        &ldquo;Members only&rdquo; or shows only to clubs it invites (
        <Sec to="5b">section 5b</Sec>).
      </LegalP>
      <LegalP>
        They can look an account up by its exact email address, and the result
        does not show the address. The admin tools do not show email addresses
        (except on the waitlist), passwords, résumés or billing details. They
        do not show messages that were not reported, who viewed what, or IP
        addresses. An IP address is the number that identifies your internet
        connection.
      </LegalP>
      <LegalP>
        <strong>One cofounder also has direct access</strong> to the systems
        that store Vibe&apos;s information and to our accounts at the companies
        in <Sec to="6">section 6</Sec>. This policy calls that person
        &ldquo;the cofounder with direct access&rdquo;. With that access, the
        person can read everything Vibe stores, including your email
        addresses, any school email typed at the quick sign-up, every message
        and the sign-in records in{" "}
        <Sec to="3d">section 3d</Sec>. The other two cofounders do not have it.
        The same cofounder&apos;s personal Gmail inbox receives the mail you
        send us (<Sec to="3g">section 3g</Sec>).
      </LegalP>
      <LegalP>
        Vibe&apos;s own database does not log what is read through direct
        access or in the admin tools. One exception: each time a full waitlist
        address is shown, that is logged first.
      </LegalP>
      <LegalP>
        When and why we read private messages is in{" "}
        <Sec to="5h">section 5h</Sec>.
      </LegalP>

      <SectionH2 n={2} />
      <LegalP>
        <strong>Age and agreement.</strong> You must be 18 or older (
        <Sec to="12">section 12</Sec>). Sign-up has one checkbox:
        &ldquo;I&apos;m 18 or older and I agree to the Terms of Service and
        Privacy Policy.&rdquo; Checking it is how you agree to this policy. We
        do not ask for a date of birth or check age any other way.
      </LegalP>
      <LegalP>
        <strong>Making an account.</strong> The sign-up page, which this policy
        calls the quick sign-up, asks for your IU or Purdue school email, then
        a username, a password and the checkbox. Your account is made right
        away, and we email a code to that school email at once. If you fix the
        address there, the code goes to the fixed one. You then set up a
        profile. You sign in with your @username and password
        (<Sec to="3a">section 3a</Sec>). We keep the school email you typed as
        a private note (<Sec to="3a">section 3a</Sec>). It does not verify you.
        To verify, type that code at the last step of setting up, or type your
        school email there and we email a code to it. You can skip that step
        and verify later in <PageLink href="/settings">Settings</PageLink>.
      </LegalP>
      <LegalP>
        <strong>Access codes and club links.</strong> While we let people in
        one group at a time (a wave), sign-up first asks for an access code:
        the one we emailed you, or a shared one a cofounder gave you. Signing
        up through a club link needs no access code (
        <Sec to="11">section 11</Sec>). Your new account uses the code or the
        link, never the school email you typed.
      </LegalP>
      <LegalP>
        <strong>Accounts made the older way.</strong> Before this version of
        the policy, sign-up could work another way. It asked for your school
        email and a password, and we emailed a code to that email. Typing it
        confirms the account and verifies the school email in one step, and the
        account signs in with that email. An account made that way that has
        not confirmed yet can still type its code at Log in. The password that
        works is the one chosen by the person who types the code, so confirming
        removes any password set for your address before then. If you type the
        code at Log in, where you just typed your password, Vibe sets that
        password again at once. If you confirm anywhere else, Vibe asks you to
        choose a password. Vibe also asks you to check the box again. You then
        set up a profile.
      </LegalP>
      <LegalP>
        Either way, you can then add a personal email in Settings if you want
        one (<Sec to="3a">section 3a</Sec>). Some older accounts sign in with a
        different email, and so can review and team accounts, and any exception
        a founder approves (<Sec to="11">section 11</Sec>). Apart from the test
        accounts below, they verify a school email in a step of its own, with
        its own code.
      </LegalP>
      <LegalP>
        <strong>What &ldquo;verified&rdquo; means.</strong> We send a
        verification code to your school email and you type it into Vibe. That
        proves you could read mail at that address at that moment. It does not
        prove that you are enrolled, employed or admitted, that you are 18 or
        older, or that you are who your profile says. Apart from the test
        accounts below, only that code verifies an account. Typing a school
        email at sign-up does not. A verified account shows a green ring beside
        its name that says &ldquo;School email confirmed&rdquo; (
        <Sec to="5a">section 5a</Sec>). A school email here means an address whose part after
        the @ is iu.edu or purdue.edu. An address verified before this version
        of the policy may instead end in .iu.edu or .purdue.edu. For a new
        address, we also check the part before the @. It has to be in the form
        each school uses for its usernames. We also refuse some shared
        addresses, such as info@. University staff and faculty have these addresses too. We do not contact
        the university. One school email is meant to verify one account. Your
        campus is your own choice, and we do not check it.
      </LegalP>
      <LegalP>
        One exception: we can mark a test account that we run ourselves as
        verified by hand, such as the account an app store&apos;s reviewer signs
        in with. Those accounts are not students.
      </LegalP>
      <LegalP>
        <strong>Before you verify.</strong> An account made with the quick
        sign-up can use Vibe before it verifies a school email. Like a verified
        account, it can post, comment, message, join and follow clubs, read a
        club&apos;s Board as a follower and show up in search. To start a
        club, or to be made a club&apos;s owner or officer, it verifies first.
        Résumés are switched off for now, so no account can open one,
        verified or not (
        <Sec to="5c">section 5c</Sec>). An account made any other way verifies
        a school email before it can use Vibe. Verifying does not hide anything
        from other accounts. An account that has not verified can still read
        everything in <Sec to="5b">section 5b</Sec>. The limits on new accounts
        and on message requests are the same for every account, verified or
        not (<Sec to="3d">sections 3d</Sec> and <Sec to="5e">5e</Sec>).
      </LegalP>

      <SectionH2 n={3} />
      <SubH3 n="3a" />
      <LegalUL bullets>
        <li>
          <strong>Sign-in email.</strong> Shown to you in{" "}
          <PageLink href="/settings">Settings</PageLink>. No other user is shown
          it. The one exception is your starter name, below. A short form of it
          (its first character and the part after the @) can also be emailed to
          your own school email or personal email (
          <Sec to="4">section 4</Sec>). Whoever can read that inbox can read the
          short form.
        </li>
        <li>
          <strong>Username and sign-in ID.</strong> You can sign in with your
          @username, which is your public handle, and your password. An account
          made with the quick sign-up has no sign-in email. Our sign-in system
          needs one, so we give the account a random sign-in ID. It looks like
          an email address, but it is not an inbox, so we cannot reach you
          through it, and we never send email to it. No other user is shown it. Once that account verifies a
          school email or adds a personal email, it can also sign in with that
          email. Where
          this policy says we write to your sign-in email, or that you write to
          us from it, an account with a sign-in ID uses an email it has verified
          or added instead. If it has none, tell us your @username, and we ask
          for other proof that the account is yours (
          <Sec to="3g">section 3g</Sec>).
        </li>
        <li>
          <strong>Password.</strong> We never store the password itself.
          Supabase, the company that runs our sign-in, stores a scrambled
          version that cannot be read back. When confirming your email
          removes a password, we note the time until you have chosen one and
          accepted the Terms. A password reset goes to the email your account
          signs in with. An account with a sign-in ID has no inbox of its own,
          so its reset goes to a school email it has verified or a personal
          email it has added, and the email names its @username. That works
          only when no other account signs in with that email. A reset never
          goes
          to a sign-in ID, or to a school email that was only typed at the quick
          sign-up. So until an account with a sign-in ID verifies a school email
          or adds a personal email, it cannot reset its password by email. Keep
          your password somewhere safe.
        </li>
        <li>
          <strong>Starter name.</strong> If you made your account before
          October 8, 2026 and have not chosen a name, your display name is the
          part of your sign-in email before the @. Anyone who sees your name on
          Vibe can read it. An account made since then starts with the name
          &quot;Member&quot;.
        </li>
        <li>
          <strong>School email.</strong> Stored once you confirm it. No other
          user is shown it. <Sec to="10">Section 10</Sec> names one gap.
        </li>
        <li>
          <strong>The school email you typed at the quick sign-up.</strong> We
          keep it as a private note on your account. It is not verified, and it
          is not the school email above. When your account is made, we read your
          school (IU or Purdue) from it. We never use it to sign you in, reset a
          password, find an account or stop anyone else from using that
          address, and two people can type the same one. No other user is shown
          it. It stays until your account is deleted.
        </li>
        <li>
          <strong>Personal email.</strong> Optional. After sign-up you can add
          a personal email. While it is on your account, we skip the yearly
          school check-in (<Sec to="9">section 9</Sec>). Adding it does not
          change your sign-in email. On an account with a sign-in ID, it becomes
          one more way to sign in, and a password reset can go to it (above). We
          email it a code
          first, and store it once you type the code. It is shown to
          you in Settings, where you can remove it. On an account with a
          sign-in ID and no verified school email, removing it leaves no way to
          reset the password by email. No other user is shown it.
        </li>
        <li>
          <strong>Proof that you agreed</strong> (<Sec to="13">section 13</Sec>)
          and, if you joined with an access code or a club link, a record of
          it (
          <Sec to="11">section 11</Sec>).
        </li>
      </LegalUL>

      <SubH3 n="3b" />
      <LegalP>Your profile holds:</LegalP>
      <LegalUL bullets>
        <li>
          everything on your profile page (<Sec to="5a">section 5a</Sec>);
        </li>
        <li>
          what you typed in the optional &ldquo;Department / school&rdquo; box
          at set-up. It is stored but not shown on your profile page (
          <Sec to="5b">section 5b</Sec>);
        </li>
        <li>
          your experience, skills and &ldquo;Working on&rdquo;. These are
          switched off for now: we keep them, but they are not shown to anyone
          (<Sec to="5a">section 5a</Sec>);
        </li>
        <li>
          up to three résumé or portfolio documents. Each is a file or an
          outside link. Résumés are switched off for now: we keep yours, but no
          one can open them (<Sec to="5c">section 5c</Sec>);
        </li>
        <li>
          the redaction bars you draw on them. These are black bars that cover
          parts of a résumé;
        </li>
        <li>
          the list of profile parts you hid (<Sec to="9">section 9</Sec>);
        </li>
        <li>
          which of your clubs show on your profile, in what order, and whether
          the title a club gave you shows (<Sec to="9">section 9</Sec>);
        </li>
        <li>
          your answers to &ldquo;What are you into?&rdquo;, asked when you set
          up or on your campus page: what you are here for, and the kinds of
          clubs you picked (such as Sports
          &amp; fitness). Only you can see them (<Sec to="5g">section 5g</Sec>),
          and you can change them in{" "}
          <PageLink href="/settings">Settings</PageLink>.
        </li>
      </LegalUL>

      <SubH3 n="3c" />
      <LegalUL bullets>
        <li>Posts, drafts, comments, likes, reposts and saves.</li>
        <li>Who you follow and who follows you.</li>
        <li>
          Clubs: memberships and roles, the title a club&apos;s owner or an
          officer gave you, clubs you follow, requests to join with your
          message, and invites. Asking to join a club also follows it. If a
          club&apos;s owner or an officer takes you out of the club, adds you to a room, gives you a
          title or removes you as a follower, we store who did it and when. If
          a club&apos;s owner asks an officer to take the club over, we store
          who asked whom, when, and when the offer runs out. We also store when
          a club last changed owners. The Vibe team&apos;s admin tools show
          that date. No other screen does, but a signed-in account could still
          read it.
        </li>
        <li>
          The Club log: what a club&apos;s owner and officers do with the club,
          and which of them did it (<Sec to="5f">section 5f</Sec>). It never
          records what members or followers read, open, tap or RSVP to.
        </li>
        <li>
          Club events and whether each is marked &ldquo;Members only&rdquo;,
          shown only to clubs it invites (and which ones) or By request,
          the cover photo and the icon its club picked for it, your RSVPs
          (Going or Interested), your requests to go to By request events and
          whether each is waiting, approved or declined, with when you asked
          and when it was answered, and personal calendar entries.
        </li>
        <li>
          Your &ldquo;Show friends when I&apos;m going&rdquo; switch, off until
          you turn it on, and when you last changed it (
          <Sec to="5">section 5</Sec>).
        </li>
        <li>
          Event check-ins: the club events you checked in at. You check in
          yourself, with the 4-digit code or the QR code on the club&apos;s
          check-in screen, or the club&apos;s owner or an officer marks you
          as here. Our database does not store the time you checked in or which
          way you did it, but Vercel&apos;s visit logs can show both
          (<Sec to="6">section 6</Sec>). If a club deletes an event after it
          ends, or after people checked in, the event is hidden and your
          check-in stays (<Sec to="8">section 8</Sec>).
        </li>
        <li>
          Updates about an event: a short text a club&apos;s owner or an
          officer sends to the people who said Going. We store its words, who
          sent it, when, and how many people it reached. If it is removed, we
          also store who removed it and when.
        </li>
        <li>Messages and everything in them.</li>
        <li>
          Message requests (<Sec to="5e">section 5e</Sec>): who asked whom, the
          chat, when, whether and when the one text was sent, and when a request
          was declined. A request&apos;s record is deleted when the person asked
          accepts, replies or starts a direct chat with the sender. A decline
          is kept 30 days (
          <Sec to="8">section 8</Sec>).
        </li>
        <li>
          Which messages are pinned in a chat, who pinned each one, and when.
        </li>
        <li>
          Your settings in each chat, your New message requests setting and
          when you last changed it, and your poll votes and sign-ups in club
          rooms.
        </li>
        <li>
          Reports you file, your block and mute lists (people, and clubs whose
          posts you muted), and the suggested people you dismissed.
        </li>
        <li>
          Otto settings, your answers to Otto&apos;s set-up questions, and
          reminders. Otto, Vibe&apos;s built-in helper, runs on our own
          software, not an AI service.
        </li>
      </LegalUL>
      <LegalP>
        <strong>Photo details.</strong> A camera saves hidden details inside a
        photo or video, such as where it was taken.
      </LegalP>
      <LegalUL bullets>
        <li>
          <strong>We strip them from:</strong> your profile photo and cover,
          photos on your own posts, work logos and résumé images. Photos
          uploaded before late September 2026 may still carry theirs.
        </li>
        <li>
          <strong>We do not strip them from:</strong> videos, photos on a
          club&apos;s posts, club logos and banners, event cover photos, photos
          and videos sent in chats, group chat photos, and résumé PDFs.
        </li>
      </LegalUL>
      <LegalP>
        <strong>Chat photos.</strong> Since our release of October 12, 2026,
        the app often makes a large photo (over about 1 MB) smaller on your
        device before it is sent in a chat. When it does, only the smaller copy
        is sent. The copy is a new picture and does not carry the hidden
        details the camera saved. This happens on your device, and we do not
        promise it for every photo. GIFs, videos and photos of about 1 MB or
        less are sent exactly as you picked them. So is any photo the app
        leaves as it is, for example a picture with see-through parts, a very
        long or very wide picture such as a scrolling screenshot or a panorama,
        or one your device could not make smaller. Photos sent in chats before
        that release were stored exactly as they were picked.
      </LegalP>
      <LegalP>
        Posts and club pages are public (<Sec to="5a">section 5a</Sec>), so a
        location inside one of those files is public too.
      </LegalP>

      <Section3d />
      <Sections3eTo3h />
    </>
  );
}
