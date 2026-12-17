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

export async function loadProviderStats(db: SupabaseClient, provider: ProviderKey): Promise<ProviderStats> {
  const modes = [provider, "compare"];
  const [sent, accepted, submitted, links] = await Promise.all([
    count(db.from("telecom_quotes").select("id", { count: "exact", head: true }).in("mode", modes).in("status", ["sent", "delivered", "opened", "accepted"])),
    count(db.from("telecom_quotes").select("id", { count: "exact", head: true }).in("mode", modes).eq("status", "accepted")),
    count(db.from("telecom_referrals").select("id", { count: "exact", head: true }).eq("provider", provider).in("status", ["sent", "partner_responded"])),
    db.from("telecom_campaign_links").select("campaign_id").eq("provider", provider),
  ]);
  let leads: number | null = 0;
  if (links.error) leads = null;
  else {
    const ids = (links.data ?? []).map((r: { campaign_id: string }) => r.campaign_id);
    leads = ids.length ? await count(db.from("leadgen_leads").select("id", { count: "exact", head: true }).in("campaign_id", ids)) : 0;
  }
  return {
    leads,
    stages: { quote_sent: sent, customer_accepted: accepted, submitted_to_partner: submitted },
  };
}

export function showCount(n: number | null | undefined): string {
  return n == null ? "—" : String(n);
}
