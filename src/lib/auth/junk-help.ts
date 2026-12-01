/**
 * "Check Junk first", for every screen that waits for a code sent to a school
 * email (components/auth/JunkHelp.tsx). The words and the one link, in a file
 * with no imports so the tests read exactly what the pages show.
 *
 * It says where to look and nothing more: not that the email is there, not
 * how fast it comes, and nothing about changing a filter. A new code cancels
 * the one before it, so looking always comes before sending again.
 */

/**
 * Outlook on the web's Junk Email folder. Fixed, the same for everyone: it
 * never carries an address, a code or anything else about the person.
 *
 * Why this host (checked Nov 30, 2026, signed out):
 * https://outlook.office.com/mail/junkemail only redirects here, with the
 * path kept, and Microsoft lists both hosts for Exchange Online
 * (https://learn.microsoft.com/en-us/microsoft-365/enterprise/urls-and-ip-address-ranges).
 * Signed out, it asks for a Microsoft sign-in first; whether it then lands
 * in Junk can't be checked without one. On Android, Outlook's app may open it
 * instead, which is what the steps below are for.
 */
export const OUTLOOK_JUNK_URL = "https://outlook.cloud.microsoft/mail/junkemail";

export const JUNK_HELP = {
  first: "Check Junk first.",
  why: "School email can put new senders there.",
  link: "Open Junk in Outlook",
  /** Read out after the link: a new tab on the web, a sheet over Vibe in the store apps. */
  linkNote: "(opens outside Vibe)",
  /**
   * Phones. From Microsoft's help for Outlook on iPhone and Android, "How do
   * I view my sent, trash, archive and other folders?":
   * https://support.microsoft.com/en-us/outlook/how-do-i-view-my-sent-trash-archive-and-other-folders
   */
  app: "In the Outlook app: tap the icon at the top left, open your school account's folders, then tap Junk Email.",
  next: "Not there? Look in Outlook's Other tab, then your school's Quarantine.",
} as const;

/** The same help for a code sent to an address that isn't a school one (older accounts). */
export const OTHER_INBOX_HELP = {
  first: "Check Spam or Junk first.",
  why: "Email from new senders can land there.",
} as const;
