import ProviderCampaign from "@/components/telecom/ProviderCampaign";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { loadProviderStats, statsScopeFor } from "@/lib/telecom/stats";
import { TELUS_MOBILITY_NOTICE } from "@/lib/telecom/config";

export default async function TelusMobilityPage() {
  const access = await requireTelecomUser();
  const stats = await loadProviderStats(getSupabaseAdmin(), "telusmobility", statsScopeFor(access));
  return (
    <>
      <PageHeader title="TELUS Business Mobility" subtitle="BYOD and Device Plans, available nationwide" />
      <p className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">{TELUS_MOBILITY_NOTICE}</p>
      <ProviderCampaign provider="telusmobility" stats={stats} />
    </>
  );
}
