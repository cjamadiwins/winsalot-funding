import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProviderKey } from "./catalogue";
import { DEFAULT_PROMOTIONS, mapPromotionRow, type Promotion } from "./promotions";

// Promotions come from telecom_promotions. Until that table exists (migration 4
// not yet approved/applied) the code defaults are used - the Rogers CA$600
// credit, unconfirmed - so quotes always show the cautious wording. A table
// that exists but is empty means "no promotions" (an admin switched them off).
export async function loadPromotions(db: SupabaseClient): Promise<Promotion[]> {
  const { data, error } = await db.from("telecom_promotions").select("*").order("provider").order("name");
  if (error) return DEFAULT_PROMOTIONS;
  return (data ?? []).map(mapPromotionRow);
}

// Which Bell/Rogers campaign (if any) a Lead Gen campaign is linked to.
// Fails closed: any error (including a missing table) = not a telecom campaign.
export async function telecomProviderForCampaign(db: SupabaseClient, campaignId: string | null | undefined): Promise<ProviderKey | null> {
  if (!campaignId) return null;
  const { data, error } = await db.from("telecom_campaign_links").select("provider").eq("campaign_id", campaignId).maybeSingle();
  if (error || !data) return null;
  return data.provider === "bell" || data.provider === "rogers" ? data.provider : null;
}
