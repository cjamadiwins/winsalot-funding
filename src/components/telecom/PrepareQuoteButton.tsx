import Link from "next/link";
import ProviderLogo from "./ProviderLogo";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getTelecomAccessIfAny } from "@/lib/telecom-auth";
import { TELECOM_PROVIDERS } from "@/lib/telecom/config";
import { telecomProviderForCampaign } from "@/lib/telecom/promotions-store";

// "Prepare & Send Quote" entry point shown at the top of a Lead Gen lead page,
// ONLY for leads in a campaign an admin linked to Bell or Rogers, and only to
// users with telecom access. It renders nothing otherwise - so lead pages of
// every other campaign and client are exactly as before.
export default async function PrepareQuoteButton({ leadId, campaignId }: { leadId: string; campaignId: string | null | undefined }) {
  const access = await getTelecomAccessIfAny();
  if (!access) return null;
  const provider = await telecomProviderForCampaign(getSupabaseAdmin(), campaignId);
  if (!provider) return null;
  const meta = TELECOM_PROVIDERS[provider];
  // Own-quote history through the session client (RLS: agents see only their own).
  const db = await createSupabaseServerClient();
  const { data } = await db.from("telecom_quotes").select("status").eq("lead_id", leadId).order("created_at", { ascending: false }).limit(20);
  const last = data?.[0]?.status as string | undefined;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2" style={{ borderColor: meta.accent, backgroundColor: meta.accentSoft }}>
      <ProviderLogo provider={provider} size="sm" />
      <span className="text-[12.5px] text-slate-700">
        Business Telecom lead{data?.length ? ` · ${data.length} quotation${data.length === 1 ? "" : "s"} (latest: ${last})` : ""}
      </span>
      <Link href={`/telecom/quotes?lead=${leadId}`} prefetch={false} className="ml-auto rounded-md px-3 py-1.5 text-sm font-semibold text-white" style={{ backgroundColor: meta.accent }}>
        Prepare &amp; Send Quote
      </Link>
    </div>
  );
}
