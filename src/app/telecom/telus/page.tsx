import ProviderCampaign from "@/components/telecom/ProviderCampaign";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { loadProviderStats, statsScopeFor } from "@/lib/telecom/stats";
import { TELUS_RESIDENTIAL_NOTICE } from "@/lib/telecom/config";

export default async function TelusPage() {
  const access = await requireTelecomUser();
  const stats = await loadProviderStats(getSupabaseAdmin(), "telus", statsScopeFor(access));
  return (
    <>
      <PageHeader title="TELUS Internet" subtitle="Alternative provider for Alberta and British Columbia" />
      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        {TELUS_RESIDENTIAL_NOTICE} Business eligibility and authorization must be confirmed before a TELUS quotation is emailed. Offered where Bell or Rogers service is unavailable.
      </p>
      <ProviderCampaign provider="telus" stats={stats} />
    </>
  );
}
