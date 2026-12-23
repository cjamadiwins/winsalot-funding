import Notice from "@/components/telecom/Notice";
import ProviderLogo from "@/components/telecom/ProviderLogo";
import QuoteBuilder, { type QuoteLeadPrefill, type QuoteRevisePrefill } from "@/components/telecom/QuoteBuilder";
import SubmitOrderButton from "@/components/telecom/SubmitOrderButton";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomUser } from "@/lib/telecom-auth";
import type { ProvinceCode } from "@/lib/telecom/catalogue";
import { parseProviderFilter, parseQuoteListFilter, QUOTE_LIST_FILTERS, QUOTE_LIST_MODE } from "@/lib/telecom/config";
import { loadPromotions } from "@/lib/telecom/promotions-store";
import { syncQuoteEmailStatuses } from "@/lib/telecom/store";
import type { QuoteDocument } from "@/lib/telecom/quote-document";
import { QUOTE_PROVINCE_CODES } from "@/lib/telecom/quote-engine";
import { recordFollowUpAction, recordQuoteResponseAction, resendQuoteAction, submitReferralAction } from "../actions";

const STATUS_STYLE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700", sent: "bg-blue-50 text-blue-800", delivered: "bg-blue-100 text-blue-900", opened: "bg-indigo-100 text-indigo-900",
  accepted: "bg-green-100 text-green-800", declined: "bg-red-50 text-red-800", expired: "bg-amber-50 text-amber-900",
};
const OPEN = ["sent", "delivered", "opened"];

function listHref(key: string, sp: { provider?: string }, leadId?: string): string {
  const p = new URLSearchParams();
  if (sp.provider) p.set("provider", sp.provider);
  if (leadId) p.set("lead", leadId);
  if (key !== "all") p.set("show", key);
  const qs = p.toString();
  return `/telecom/quotes${qs ? `?${qs}` : ""}`;
}

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string; lead?: string; revise?: string; address?: string; show?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const filter = parseProviderFilter(sp.provider);
  await requireTelecomUser();
  // Bring sent/delivered/opened up to date from the existing email log, then
  // list through the session client so an agent only sees their own quotes.
  await syncQuoteEmailStatuses(getSupabaseAdmin()).catch(() => undefined);
  const db = await createSupabaseServerClient();
  const promotions = await loadPromotions(getSupabaseAdmin());

  // "Prepare & Send Quote" from a lead: prefill from the lead the user can see (their own RLS view).
  let lead: QuoteLeadPrefill | null = null;
  const leadId = sp.lead && /^[0-9a-f-]{36}$/i.test(sp.lead) ? sp.lead : null;
  if (leadId) {
    const { data } = await db.from("leadgen_leads").select("id, business_name, contact_name, phone, email, street_address, city, province").eq("id", leadId).maybeSingle();
    if (data) {
      const prov = String(data.province ?? "").toUpperCase();
      lead = {
        id: data.id as string, province: QUOTE_PROVINCE_CODES.includes(prov as ProvinceCode) ? (prov as ProvinceCode) : null,
        customer: { businessName: (data.business_name as string) ?? "", contactName: (data.contact_name as string) ?? "", email: (data.email as string) ?? "", phone: (data.phone as string) ?? "", serviceAddress: (data.street_address as string) ?? "", city: (data.city as string) ?? "" },
      };
    }
  }

  // "Revise": load a saved quotation's inputs (RLS: an agent only sees their own) into the builder.
  let revise: QuoteRevisePrefill | null = null;
  if (sp.revise && /^[0-9a-f-]{36}$/i.test(sp.revise)) {
    const { data } = await db.from("telecom_quotes").select("id, lead_id, document").eq("id", sp.revise).maybeSingle();
    const doc = data?.document as QuoteDocument | undefined;
    if (data && doc?.request) {
      revise = {
        id: data.id as string, ref: doc.ref, province: doc.request.province, mode: doc.request.mode, selections: doc.request.selections,
        customer: doc.customer, leadId: (data.lead_id as string) ?? null, currentMonthlyBillCents: doc.request.currentMonthlyBillCents ?? null,
        addressType: doc.request.addressType, xfinityCrossSell: doc.request.xfinityCrossSell, xfinityCrossSellConfirmed: doc.request.xfinityCrossSellConfirmed,
      };
    }
  }

  let q = db.from("telecom_quotes").select("id, ref, mode, province, status, sent_at, next_follow_up_on, follow_ups_done, lead_id, document, created_at").order("created_at", { ascending: false }).limit(200);
  if (lead) q = q.eq("lead_id", lead.id);
  // The saved list has its own filter (?show=) and ignores the top-bar provider
  // switcher, so a quotation can never be hidden by the campaign view.
  const show = parseQuoteListFilter(sp.show);
  if (show !== "all") q = q.eq("mode", QUOTE_LIST_MODE[show]);
  const { data: quotes } = await q;
  const rows = quotes ?? [];
  return (
    <>
      <PageHeader title="Customer Quotations" subtitle="Bell, Rogers, TELUS Internet, TELUS Mobility or side-by-side comparison" />
      <Notice ok={sp.ok} error={sp.error} />
      <FilterNote filter={filter} />
      {lead && <p className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Preparing a quotation for <b>{lead.customer.businessName}</b>. Customer details were filled in from the lead; the quotation will be saved to this lead&apos;s history.</p>}
      {revise && <p className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">Revising <b>{revise.ref}</b>. Saving creates a new quotation; the original stays in the history unchanged.</p>}
      <QuoteBuilder key={revise?.id ?? lead?.id ?? "new"} initialAddressType={sp.address === "residential" ? "residential" : "commercial"} initialMode={filter === "all" ? "compare" : filter} promotions={promotions} lead={lead} revise={revise} />
      <section className="mt-8 overflow-x-auto rounded-xl border bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
          <h2 className="text-sm font-semibold">{lead ? "Quotation history for this lead" : "Saved quotations"}</h2>
          <nav aria-label="Filter saved quotations" className="inline-flex overflow-hidden rounded-md border text-xs">
            {QUOTE_LIST_FILTERS.map((f) => (
              <a key={f.key} href={listHref(f.key, sp, lead?.id)} aria-current={show === f.key ? "true" : undefined} className={`px-3 py-1.5 ${show === f.key ? "bg-slate-900 text-white" : "bg-white"}`}>{f.label}</a>
            ))}
          </nav>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">Ref</th><th className="px-4 py-2">For</th><th className="px-4 py-2">Customer</th><th className="px-4 py-2">Province</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Sent</th><th className="px-4 py-2">Follow-ups</th><th className="px-4 py-2">Actions</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-500">{show === "all" ? "No saved quotations yet." : "No saved quotations match this filter."}</td></tr>}
            {rows.map((r) => {
              const id = r.id as string;
              const status = r.status as string;
              const providers = [...new Map(((r.document as { providers: { provider: "bell" | "rogers"; providerName: string }[] }).providers ?? []).map((p) => [p.provider, p])).values()];
              const revisionOf = (r.document as { revisionOf?: string }).revisionOf;
              const hasRequest = Boolean((r.document as { request?: unknown }).request);
              return (
                <tr key={id} className="border-t align-top">
                  <td className="px-4 py-2 font-mono text-xs">{r.ref as string}{revisionOf ? <span className="block text-[10px] text-slate-500">revises {revisionOf}</span> : null}</td>
                  <td className="px-4 py-2">{r.mode === "compare" ? <span className="flex gap-1"><ProviderLogo provider="bell" size="sm" /><ProviderLogo provider="rogers" size="sm" /></span> : <ProviderLogo provider={r.mode as "bell" | "rogers" | "telus"} size="sm" xfinity={(r.document as { request?: { addressType?: string } }).request?.addressType === "residential"} />}</td>
                  <td className="px-4 py-2">{(r.document as { customer: { businessName: string } }).customer.businessName}</td>
                  <td className="px-4 py-2">{r.province as string}</td>
                  <td className="px-4 py-2"><span className={`rounded px-1.5 py-0.5 text-xs capitalize ${STATUS_STYLE[status] ?? ""}`}>{status}</span></td>
                  <td className="px-4 py-2 text-xs tabular-nums">{r.sent_at ? (r.sent_at as string).slice(0, 10) : "-"}</td>
                  <td className="px-4 py-2 text-xs tabular-nums">{r.follow_ups_done as number}{r.next_follow_up_on ? ` · next ${r.next_follow_up_on as string}` : ""}</td>
                  <td className="px-4 py-2">
                    {hasRequest && <a href={`/telecom/quotes?revise=${id}`} className="mb-1 mr-1 inline-block rounded border px-2 py-0.5 text-xs">Revise</a>}
                    {OPEN.includes(status) && (
                      <div className="flex flex-wrap gap-1">
                        <form action={resendQuoteAction}><input type="hidden" name="id" value={id} /><button className="rounded border px-2 py-0.5 text-xs">Resend</button></form>
                        <form action={recordFollowUpAction}><input type="hidden" name="id" value={id} /><button className="rounded border px-2 py-0.5 text-xs">Log follow-up</button></form>
                        <form action={recordQuoteResponseAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="response" value="accepted" /><button className="rounded border border-green-700 px-2 py-0.5 text-xs text-green-800">Customer wants to proceed</button></form>
                        <form action={recordQuoteResponseAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="response" value="declined" /><button className="rounded border px-2 py-0.5 text-xs">Declined</button></form>
                      </div>
                    )}
                    {status === "accepted" && <div className="mb-2"><SubmitOrderButton href={`/telecom/orders/new?quote=${id}`} compact /></div>}
                    {status === "accepted" && (
                      <form action={submitReferralAction} className="space-y-1">
                        <input type="hidden" name="quoteId" value={id} />
                        <input type="hidden" name="returnTo" value="quotes" />
                        <div className="flex flex-wrap items-center gap-1">
                          <select name="provider" aria-label="Provider to refer to" className="rounded border px-1 py-0.5 text-xs" defaultValue={providers[0]?.provider}>
                            {providers.map((p) => <option key={p.provider} value={p.provider}>{p.providerName}</option>)}
                          </select>
                          <button className="rounded bg-slate-900 px-2 py-0.5 text-xs text-white">Refer for admin approval</button>
                        </div>
                        <label className="flex items-start gap-1 text-[11px] text-slate-600"><input type="checkbox" name="consent" className="mt-0.5" />The customer agreed to be contacted by the provider and to have their details shared.</label>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
