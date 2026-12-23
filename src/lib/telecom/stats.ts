import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProviderKey } from "./catalogue";
import type { TelecomMainStage } from "./pipeline";

// Live per-provider campaign figures. A number is a real count (0 when there
// are genuinely no records); null means "live data not yet connected" and the
// UI shows a dash. Counts only - no customer data, no commission data.
export type ProviderStats = {
  leads: number | null;
  stages: Partial<Record<TelecomMainStage, number | null>>;
};

async function count(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number | null> {
  try {
    const { count: n, error } = await q;
    return error ? null : (n ?? 0);
  } catch {
    return null;
  }
}

export function emptyStats(): ProviderStats {
  return { leads: null, stages: {} };
}

// Scope of a stats query. Admins see company-wide totals (no scope). An agent
// is always scoped to their own records: quotes/referrals they created and
// leads assigned to them.
export type StatsScope = { agentId: string } | undefined;

// Resolve the scope for a telecom access level. Fails closed: an agent with no
// user id gets an id that matches nothing rather than company-wide totals.
export function statsScopeFor(access: { level: "admin" | "agent"; user: { id: string } }): StatsScope {
  return access.level === "admin" ? undefined : { agentId: access.user.id || "none" };
}

export async function loadProviderStats(db: SupabaseClient, provider: ProviderKey, scope?: StatsScope): Promise<ProviderStats> {
  // "compare" quotes are Bell + Rogers only; TELUS is always quoted on its own.
  const modes = provider === "telus" || provider === "telusmobility" ? [provider] : [provider, "compare"];
  const quotes = () => {
    const q = db.from("telecom_quotes").select("id", { count: "exact", head: true }).in("mode", modes);
    return scope ? q.eq("created_by", scope.agentId) : q;
  };
  const referrals = () => {
    const q = db.from("telecom_referrals").select("id", { count: "exact", head: true }).eq("provider", provider).in("status", ["sent", "partner_responded"]);
    return scope ? q.eq("created_by", scope.agentId) : q;
  };
  const [sent, accepted, submitted, links] = await Promise.all([
    count(quotes().in("status", ["sent", "delivered", "opened", "accepted"])),
    count(quotes().eq("status", "accepted")),
    count(referrals()),
    db.from("telecom_campaign_links").select("campaign_id").eq("provider", provider),
  ]);
  let leads: number | null = 0;
  if (links.error) leads = null;
  else {
    const ids = (links.data ?? []).map((r: { campaign_id: string }) => r.campaign_id);
    if (!ids.length) leads = 0;
    else {
      const q = db.from("leadgen_leads").select("id", { count: "exact", head: true }).in("campaign_id", ids);
      leads = await count(scope ? q.eq("assigned_agent_id", scope.agentId) : q);
    }
  }
  return {
    leads,
    stages: { quote_sent: sent, customer_accepted: accepted, submitted_to_partner: submitted },
  };
}

export function showCount(n: number | null | undefined): string {
  return n == null ? "—" : String(n);
}
