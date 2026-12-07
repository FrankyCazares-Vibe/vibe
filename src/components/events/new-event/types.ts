/**
 * The New event sheet's props (round 5, Dec 7, 2026). campus-home.tsx's
 * `CreateEventModal` is a thin wrapper over the sheet and keeps these props,
 * so the six doors that open it (Campus → Events on a computer, an event
 * card's Edit, the club page's "+", the club's Events section, setup, Up
 * next) keep working unchanged.
 *
 * Types only, so nothing here pulls campus-home.tsx into this folder's
 * bundle (it imports the sheet: a runtime import back would be a cycle).
 */
import type { CampusEvent } from "@/app/campus/campus-home";

/** A club the officer may post for: owner or admin of a checked club. */
export type EligibleOrg = {
  id: string;
  name: string;
  handle: string;
  verified: boolean;
  role: string;
  /** The club's picture for the seal row; without it the initials tile shows. */
  logo_url?: string | null;
};

export type NewEventSheetProps = {
  eligibleOrgs: EligibleOrg[];
  onClose: () => void;
} & (
  | { editing?: undefined; onCreated: () => void; onSaved?: undefined }
  | {
      /** EDIT MODE: prefilled from this event and saved with PATCH
       *  /api/events/[id], sending only what changed. The club can't
       *  change, so `eligibleOrgs` is unused. */
      editing: CampusEvent;
      /** The saved event as one GET /api/events item, or null when it saved
       *  but couldn't be read back (the caller refetches). */
      onSaved: (next: CampusEvent | null) => void;
      onCreated?: undefined;
    }
);
