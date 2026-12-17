import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { requireLeadgenUser } from "./leadgen-auth";
import { createSupabaseServerClient } from "./supabase-server";
import { isTelecomEnabled } from "./telecom/config";
import type { LeadgenUserRow } from "./leadgen-types";

// Access gate for the Business Telecom workspace (/telecom). Built on the
// existing Lead Gen session gate so agent accounts, deactivation and the
// per-CRM auth cookie are all reused, never re-implemented.
//  - Feature flag off  -> 404 for everyone (workspace is invisible).
//  - Client logins     -> always denied.
//  - Lead Gen admins   -> full telecom access.
//  - Lead Gen agents   -> only with an active telecom_access row. Fails
//    CLOSED: if the row (or the table, before its migration is applied)
//    can't be read, the agent is denied.
export type TelecomAccess = { user: LeadgenUserRow; level: "admin" | "agent" };

// Non-redirecting check, used to decide whether to show the sidebar group.
export async function getTelecomAgentAccess(userId: string): Promise<boolean> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("telecom_access").select("active").eq("user_id", userId).maybeSingle();
  return data?.active === true;
}

export const requireTelecomUser = cache(async (): Promise<TelecomAccess> => {
  if (!isTelecomEnabled()) notFound();
  const user = await requireLeadgenUser();
  if (user.role === "client") redirect("/client");
  if (user.role === "admin") return { user, level: "admin" };
  if (!(await getTelecomAgentAccess(user.id))) notFound();
  return { user, level: "agent" };
});

export async function requireTelecomAdmin(): Promise<TelecomAccess> {
  const access = await requireTelecomUser();
  if (access.level !== "admin") notFound();
  return access;
}

// Non-redirecting, non-404 check for UI that merely decides whether to SHOW a
// telecom entry point inside an existing CRM page (e.g. the lead page). Returns
// null whenever telecom is off or the caller has no telecom access.
export async function getTelecomAccessIfAny(): Promise<TelecomAccess | null> {
  if (!isTelecomEnabled()) return null;
  try {
    const user = await requireLeadgenUser();
    if (user.role === "admin") return { user, level: "admin" };
    if (user.role === "agent" && (await getTelecomAgentAccess(user.id))) return { user, level: "agent" };
  } catch {
    return null;
  }
  return null;
}
