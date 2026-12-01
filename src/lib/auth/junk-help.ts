/**
 * "Check Junk first", for every screen that waits for a code sent to a school
 * email (components/auth/JunkHelp.tsx). The words and the one link, in a file
 * with no imports so the tests read exactly what the pages show.
 *
 * It says where to look, and that the code can be used from there: the email
 * doesn't have to be moved, its pictures loaded or its sender trusted. It
 * doesn't say the email is there, how fast it comes or why it might be in
 * Junk, and it never asks anyone to change a filter. Looking always comes
 * before sending again.
 *
 * The link may not work for everyone, so written steps always show under it.
 */

/**
 * Outlook on the web's Junk Email folder. Fixed, the same for everyone: it
 * never carries an address, a code or anything else about the person.
 *
 * Why this host (checked Nov 30, 2026, signed out):
 * https://outlook.office.com/mail/junkemail only redirects here, with the
 * path kept, and Microsoft lists both hosts for Exchange Online
 * (https://learn.microsoft.com/en-us/microsoft-365/enterprise/urls-and-ip-address-ranges).
 * Signed out, it asks for a Microsoft sign-in first. It wasn't tested with a
 * student account, so whether it then lands in Junk isn't known. On
 * Android, Outlook's app may open it instead. The written steps are for both.
 */
export const OUTLOOK_JUNK_URL = "https://outlook.cloud.microsoft/mail/junkemail";

export const JUNK_HELP = {
  first: "Check Junk first.",
  use: "You can use the code from there.",
  link: "Open Junk in Outlook",
  /** Read out after the link: a new tab on the web, a sheet over Vibe in the store apps. */
  linkNote: "(opens outside Vibe)",
  /**
   * The same folder without the link. From Microsoft's "Filter junk email and
   * spam in Outlook" (business Outlook, new Outlook and Outlook on the web):
   * "select Junk Email in the folder list".
   * https://support.microsoft.com/en-us/outlook/filter-junk-email-and-spam-in-outlook
   */
  steps: "Or open Outlook and select Junk Email in the folder list.",
  /**
   * Touch screens, instead of `steps`. From Microsoft's help for Outlook on
   * iPhone and Android, "How do I view my sent, trash, archive and other
   * folders?":
   * https://support.microsoft.com/en-us/outlook/how-do-i-view-my-sent-trash-archive-and-other-folders
   */
  appSteps: "Or in the Outlook app: tap the icon at the top left, open your school account's folders, then tap Junk Email.",
  next: "Not there? Look in Outlook's Other tab, then your school's Quarantine.",
} as const;

/** The same help for a code sent to an address that isn't a school one (older accounts). */
export const OTHER_INBOX_HELP = {
  first: "Check Spam or Junk first.",
  use: "You can use the code from there.",
} as const;
