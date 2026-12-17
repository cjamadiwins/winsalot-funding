import Link from "next/link";
import ProviderLogo from "./ProviderLogo";
import SubmitOrderButton from "./SubmitOrderButton";
import { ORDER_STATUS_LABELS, ORDER_STATUS_STYLE, type OrderStatus } from "@/lib/telecom/order";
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
  // Orders saved under this customer (RLS: agents see only their own). A missing table just shows none.
  const { data: orders } = await db.from("telecom_orders").select("id, ref, status").eq("lead_id", leadId).order("submitted_at", { ascending: false }).limit(10);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2" style={{ borderColor: meta.accent, backgroundColor: meta.accentSoft }} data-telecom-profile>
      <ProviderLogo provider={provider} size="sm" />
      <span className="text-[12.5px] text-slate-700">
        Business Telecom lead{data?.length ? ` · ${data.length} quotation${data.length === 1 ? "" : "s"} (latest: ${last})` : ""}
      </span>
      <Link href={`/telecom/quotes?lead=${leadId}`} prefetch={false} className="ml-auto rounded-md px-3 py-1.5 text-sm font-semibold text-white" style={{ backgroundColor: meta.accent }}>
        Prepare &amp; Send Quote
      </Link>
      <SubmitOrderButton href={`/telecom/orders/new?lead=${leadId}&provider=${provider}`} />
      {orders && orders.length > 0 && (
        <div className="flex w-full flex-wrap items-center gap-2 text-xs" aria-label="Orders for this customer">
          <span className="font-semibold text-slate-700">Orders:</span>
          {orders.map((o) => (
            <Link key={o.id as string} href={`/telecom/orders/${o.id}`} prefetch={false} className={`rounded px-1.5 py-0.5 ${ORDER_STATUS_STYLE[o.status as OrderStatus]}`}>
              {o.ref as string} · {ORDER_STATUS_LABELS[o.status as OrderStatus]}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
