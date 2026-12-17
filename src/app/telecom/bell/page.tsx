import ProviderCampaign from "@/components/telecom/ProviderCampaign";
import PromotionBanner, { LandlineCreditBanner } from "@/components/telecom/PromotionBanner";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { loadProviderStats } from "@/lib/telecom/stats";

export default async function BellPage() {
  await requireTelecomUser();
  const stats = await loadProviderStats(getSupabaseAdmin(), "bell");
  return (
    <>
      <PageHeader title="Bell Business" subtitle="Provider campaign workspace" />
      <PromotionBanner provider="bell" promotions={[]} asOf={new Date().toISOString().slice(0, 10)} />
      <LandlineCreditBanner />
      <ProviderCampaign provider="bell" stats={stats} />
    </>
  );
}
