import Notice from "@/components/telecom/Notice";
import ProviderLogo from "@/components/telecom/ProviderLogo";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { TELECOM_PARTNER_NAME, parseProviderFilter } from "@/lib/telecom/config";
import { REFERRAL_MILESTONE_LABELS, type SubmissionDraft } from "@/lib/telecom/submission";
import { approveReferralAction, forwardReferralAction, recordMilestoneAction, rejectReferralAction, submitReferralAction } from "../actions";

const LABEL: Record<string, string> = {
  draft: "Draft", pending_approval: "Awaiting admin approval", approved: "Approved - not yet emailed", sent: "Sent to partner", rejected: "Rejected", partner_responded: "Partner responded",
};

type Search = { provider?: string; ok?: string; error?: string };
const btn = "rounded-md border px-2 py-1 text-xs font-medium";

export default async function Page({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const filter = parseProviderFilter(sp.provider);
  const { level } = await requireTelecomUser();
  const isAdmin = level === "admin";
  // Session client: row-level security limits an agent to their own quotes and referrals.
  const db = await createSupabaseServerClient();
  // The commission-paid date is Winsalot revenue information: only fetched for admins.
  const columns = `id, ref, provider, quote_id, draft, status, rejection_reason, submitted_on, sale_confirmed_on, installed_on, created_at${isAdmin ? ", commission_paid_on" : ""}`;
  const { data: referrals } = await db.from("telecom_referrals").select(columns).returns<Record<string, unknown>[]>().order("created_at", { ascending: false }).limit(200);
  const { data: quotes } = await db.from("telecom_quotes").select("id, ref, document, status, created_at").order("created_at", { ascending: false }).limit(100);
  const quoteRef = new Map((quotes ?? []).map((q) => [q.id as string, q.ref as string]));
  // Only quotations the customer has said yes to (status "accepted") can be referred.
  const referable = (quotes ?? []).filter((q) => q.status === "accepted" && !(q.document as { isPreview?: boolean }).isPreview);
  const rows = (referrals ?? []).filter((r) => filter === "all" || r.provider === filter);
  return (
    <>
      <PageHeader title="Partner Submissions" subtitle={`Referrals to ${TELECOM_PARTNER_NAME} (Sarsh Solutions) · admin approval required before anything is emailed`} />
      <Notice ok={sp.ok} error={sp.error} />
      <FilterNote filter={filter} />
      <p className="mb-4 text-xs text-slate-600">A referral needs recorded customer consent and admin approval before it is emailed. Bell, Rogers and TELUS referrals are separate and clearly labelled in the email. Duplicate customers are blocked per provider.</p>

      <form action={submitReferralAction} className="mb-6 grid gap-3 rounded-xl border bg-white p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <h2 className="text-sm font-semibold sm:col-span-2 lg:col-span-4">Submit a referral for approval</h2>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Quotation</span>
          <select name="quoteId" required className="w-full rounded-md border px-2 py-1.5">
            <option value="">Select a quotation the customer accepted</option>
            {referable.map((q) => <option key={q.id as string} value={q.id as string}>{q.ref as string} - {(q.document as { customer: { businessName: string } }).customer.businessName}</option>)}
          </select></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Customer is interested in</span>
          <select name="provider" required className="w-full rounded-md border px-2 py-1.5"><option value="bell">Bell</option><option value="rogers">Rogers</option><option value="telus">TELUS</option></select></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Customer phone (if not on the quote)</span>
          <input name="phone" className="w-full rounded-md border px-2 py-1.5" /></label>
        <label className="flex items-start gap-2 self-end"><input type="checkbox" name="consent" className="mt-1" />
          <span className="text-xs">The customer agreed to share their details with {TELECOM_PARTNER_NAME} for this provider.</span></label>
        <div className="sm:col-span-2 lg:col-span-4"><button className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white">Submit for approval</button></div>
      </form>

      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr>
            <th className="px-4 py-2">Ref</th><th className="px-4 py-2">Provider</th><th className="px-4 py-2">Business</th><th className="px-4 py-2">Quote</th><th className="px-4 py-2">Status</th>
            <th className="px-4 py-2">Sent</th><th className="px-4 py-2">{REFERRAL_MILESTONE_LABELS.sale_confirmed}</th><th className="px-4 py-2">{REFERRAL_MILESTONE_LABELS.installed}</th>
            {isAdmin && <><th className="px-4 py-2">{REFERRAL_MILESTONE_LABELS.commission_paid}</th><th className="px-4 py-2">Actions</th></>}
          </tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={isAdmin ? 10 : 8} className="px-4 py-6 text-center text-slate-500">No referrals yet.</td></tr>}
            {rows.map((r) => {
              const d = r.draft as SubmissionDraft;
              const id = r.id as string;
              const next = !r.sale_confirmed_on ? "sale_confirmed" : !r.installed_on ? "installed" : !r.commission_paid_on ? "commission_paid" : null;
              return (
                <tr key={id} className="border-t align-top">
                  <td className="px-4 py-2 font-mono text-xs">{r.ref as string}</td>
                  <td className="px-4 py-2"><ProviderLogo provider={r.provider as "bell" | "rogers" | "telus"} size="sm" /></td>
                  <td className="px-4 py-2">{d.businessName}</td>
                  <td className="px-4 py-2 font-mono text-xs">{quoteRef.get(r.quote_id as string) ?? ""}</td>
                  <td className="px-4 py-2">{LABEL[r.status as string]}{r.rejection_reason ? <div className="text-xs text-slate-500">{r.rejection_reason as string}</div> : null}</td>
                  <td className="px-4 py-2 text-xs tabular-nums">{(r.submitted_on as string) ?? "-"}</td>
                  <td className="px-4 py-2 text-xs tabular-nums">{(r.sale_confirmed_on as string) ?? "-"}</td>
                  <td className="px-4 py-2 text-xs tabular-nums">{(r.installed_on as string) ?? "-"}</td>
                  {isAdmin && (
                    <>
                      <td className="px-4 py-2 text-xs tabular-nums">{(r.commission_paid_on as string) ?? "-"}</td>
                      <td className="px-4 py-2">
                        {r.status === "pending_approval" && (
                          <div className="flex flex-wrap gap-2">
                            <form action={approveReferralAction}><input type="hidden" name="id" value={id} /><button className={btn}>Approve</button></form>
                            <form action={rejectReferralAction} className="flex gap-1"><input type="hidden" name="id" value={id} /><input name="reason" required placeholder="Reason" className="w-28 rounded-md border px-1 py-1 text-xs" /><button className={btn}>Reject</button></form>
                          </div>
                        )}
                        {r.status === "approved" && (
                          <form action={forwardReferralAction}><input type="hidden" name="id" value={id} /><button className={`${btn} border-slate-900`}>Email to {TELECOM_PARTNER_NAME}</button></form>
                        )}
                        {(r.status === "sent" || r.status === "partner_responded") && next && (
                          <form action={recordMilestoneAction} className="flex gap-1"><input type="hidden" name="id" value={id} /><input type="hidden" name="milestone" value={next} />
                            <input type="date" name="date" required className="rounded-md border px-1 py-1 text-xs" /><button className={btn}>Record {REFERRAL_MILESTONE_LABELS[next].toLowerCase()}</button></form>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
