import ProviderCampaign from "@/components/telecom/ProviderCampaign";
import PromotionBanner from "@/components/telecom/PromotionBanner";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { loadProviderStats, statsScopeFor } from "@/lib/telecom/stats";
import { loadPromotions } from "@/lib/telecom/promotions-store";

export default async function RogersPage() {
  const access = await requireTelecomUser();
  const db = getSupabaseAdmin();
  const promotions = await loadPromotions(db);
  const stats = await loadProviderStats(db, "rogers", statsScopeFor(access));
  return (
    <>
      <PageHeader title="Rogers Business" subtitle="Provider campaign workspace" />
      <PromotionBanner provider="rogers" promotions={promotions} asOf={new Date().toISOString().slice(0, 10)} />
      <ProviderCampaign provider="rogers" stats={stats} />
    </>
  );
}
