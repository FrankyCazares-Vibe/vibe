import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { NAME_NOT_ALLOWED, NAME_NOT_ALLOWED_CODE, isDisplayNameAllowed, nameChangeRefused } from "./name-rule";

/**
 * The display name rule (name-rule.ts) where a name is saved: PATCH
 * /api/me/profile, POST /api/me/profile-sync and the onboarding profile step.
 *
 * ONLY A NEW NAME IS CHECKED. The forms send the whole profile on every
 * autosave, so a name already on the account always saves again as it is.
 * The stored name is read only when the submitted one breaks the rule, which
 * is close to never. If it can't be read, the name counts as new and the
 * rule stays on.
 *
 * The database checks the same rule when a name changes
 * (`users_name_rule`); `isNameRuleRefusal` spots that refusal so a route can
 * answer it the same way instead of with a 500.
 */

/** True when `name` is a NEW name the rule refuses for this account. */
export async function newNameRefused(service: SupabaseClient, userId: string, name: string): Promise<boolean> {
  if (isDisplayNameAllowed(name)) return false;
  const { data, error } = await service.from("users").select("name").eq("id", userId).maybeSingle();
  if (error) console.error("[name rule] stored name read", error.code ?? "");
  const stored = (data as { name?: unknown } | null)?.name;
  return nameChangeRefused(name, typeof stored === "string" ? stored : null);
}

/** The 422 for a refused name, with the field so the form can point at it. */
export function nameNotAllowedResponse(field = "name"): NextResponse {
  return NextResponse.json(
    { ok: false, code: NAME_NOT_ALLOWED_CODE, error: NAME_NOT_ALLOWED, field },
    { status: 422 },
  );
}

/** Is this write error the database's name rule? */
export function isNameRuleRefusal(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  return !!error && error.code === "23514" && /name_not_allowed/.test(error.message ?? "");
}
