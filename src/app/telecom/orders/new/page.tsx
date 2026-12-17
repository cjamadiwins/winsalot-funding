import Notice from "@/components/telecom/Notice";
import OrderForm from "@/components/telecom/OrderForm";
import ProviderLogo from "@/components/telecom/ProviderLogo";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { parseProviderFilter } from "@/lib/telecom/config";
import type { QuoteDocument } from "@/lib/telecom/quote-document";

const UUID = /^[0-9a-f-]{36}$/i;

// Submit Order entry. With ?quote= it shows the order form for that accepted
// quotation; otherwise (from the pipeline or a customer profile) it lists the
// accepted quotations the user can order from. Reads use the session client,
// so an agent only ever sees their own quotations.
export default async function Page({ searchParams }: { searchParams: Promise<{ quote?: string; lead?: string; provider?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const access = await requireTelecomUser();
  const db = await createSupabaseServerClient();
  const filter = parseProviderFilter(sp.provider);

  if (sp.quote && UUID.test(sp.quote)) {
    const { data } = await db.from("telecom_quotes").select("id, ref, status, lead_id, document").eq("id", sp.quote).maybeSingle();
    const doc = data?.document as QuoteDocument | undefined;
    if (!data || !doc) return <><PageHeader title="Submit Order" /><Notice error="Quotation not found." /></>;
    if (data.status !== "accepted") return <><PageHeader title="Submit Order" /><Notice error={`Quotation ${data.ref} is not accepted yet. Record that the customer wants to proceed on the Customer Quotations page first.`} /></>;
    const provider = filter !== "all" && doc.providers.some((p) => p.provider === filter) ? filter : doc.providers[0].provider;
    return (
      <>
        <PageHeader title="Submit Order" subtitle={`From accepted quotation ${data.ref} · ${doc.customer.businessName}`} />
        <Notice ok={sp.ok} error={sp.error} />
        <OrderForm quoteId={data.id as string} leadId={(data.lead_id as string) ?? null} document={doc} provider={provider} isAdmin={access.level === "admin"} />
      </>
    );
  }

  let q = db.from("telecom_quotes").select("id, ref, mode, province, document, created_at").eq("status", "accepted").order("created_at", { ascending: false }).limit(100);
  if (sp.lead && UUID.test(sp.lead)) q = q.eq("lead_id", sp.lead);
  if (filter !== "all") q = q.in("mode", [filter, "compare"]);
  const { data } = await q;
  const rows = data ?? [];
  return (
    <>
      <PageHeader title="Submit Order" subtitle="Choose the accepted quotation to order from" />
      <Notice ok={sp.ok} error={sp.error} />
      <section className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">Quotation</th><th className="px-4 py-2">For</th><th className="px-4 py-2">Customer</th><th className="px-4 py-2">Province</th><th className="px-4 py-2" /></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No accepted quotations. Send a quotation and record that the customer wants to proceed first (Customer Quotations).</td></tr>}
            {rows.map((r) => (
              <tr key={r.id as string} className="border-t">
                <td className="px-4 py-2 font-mono text-xs">{r.ref as string}</td>
                <td className="px-4 py-2">{r.mode === "compare" ? <span className="flex gap-1"><ProviderLogo provider="bell" size="sm" /><ProviderLogo provider="rogers" size="sm" /></span> : <ProviderLogo provider={r.mode as "bell" | "rogers" | "telus"} size="sm" />}</td>
                <td className="px-4 py-2">{(r.document as QuoteDocument).customer.businessName}</td>
                <td className="px-4 py-2">{r.province as string}</td>
                <td className="px-4 py-2 text-right"><a href={`/telecom/orders/new?quote=${r.id}${filter === "all" ? "" : `&provider=${filter}`}`} className="rounded-md bg-emerald-700 px-3 py-1 text-xs font-semibold text-white">Start order</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
