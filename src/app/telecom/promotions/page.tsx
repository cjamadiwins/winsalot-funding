import Notice from "@/components/telecom/Notice";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomAdmin } from "@/lib/telecom-auth";
import { loadPromotions } from "@/lib/telecom/promotions-store";
import { TELECOM_PROVIDERS } from "@/lib/telecom/config";
import { savePromotionAction } from "../actions";

// ADMIN ONLY. Provider promotions such as the Rogers CA$600 bill credit.
// A promotion is shown to customers as information only: it never changes a
// monthly price, tax or saving, and is never applied to Bell.
export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireTelecomAdmin();
  const sp = await searchParams;
  const promotions = await loadPromotions(getSupabaseAdmin());
  return (
    <>
      <PageHeader title="Promotions" subtitle="Admin only · bill credits shown on quotes and emails" />
      <Notice ok={sp.ok} error={sp.error} />
      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        Promotions are described to customers as a one-time bill credit applied by the provider once eligibility is confirmed - never as cash back or a monthly discount. Leave eligibility unconfirmed until the provider has confirmed the conditions.
      </p>
      {promotions.map((p) => (
        <form key={p.id} action={savePromotionAction} className="mb-5 max-w-3xl space-y-3 rounded-xl border bg-white p-4 text-sm" style={{ borderTop: `4px solid ${TELECOM_PROVIDERS[p.provider].accent}` }}>
          <input type="hidden" name="id" value={p.id} />
          <input type="hidden" name="provider" value={p.provider} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">Name</span><input name="name" defaultValue={p.name} className="w-full rounded-md border px-2 py-1.5" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">Credit amount (CAD)</span><input name="amount" defaultValue={(p.amountCents / 100).toFixed(2)} inputMode="decimal" className="w-full rounded-md border px-2 py-1.5" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">Provinces (blank = all; e.g. ON AB)</span><input name="provinces" defaultValue={p.provinces.join(" ")} className="w-full rounded-md border px-2 py-1.5" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">Applicable plan ids (blank = all internet plans)</span><input name="planIds" defaultValue={p.planIds.join(" ")} className="w-full rounded-md border px-2 py-1.5" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">Starts</span><input name="startsOn" type="date" defaultValue={p.startsOn ?? ""} className="w-full rounded-md border px-2 py-1.5" /></label>
            <label><span className="mb-1 block text-xs font-semibold text-slate-600">Expires (inclusive)</span><input name="expiresOn" type="date" defaultValue={p.expiresOn ?? ""} className="w-full rounded-md border px-2 py-1.5" /></label>
          </div>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Eligibility conditions (shown to customers)</span><textarea name="eligibility" defaultValue={p.eligibility} rows={3} className="w-full rounded-md border px-2 py-1.5" /></label>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" name="confirmed" defaultChecked={p.eligibilityConfirmed} /> Eligibility confirmed by {TELECOM_PROVIDERS[p.provider].name}</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={p.active} /> Active</label>
            <button className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white">Save</button>
          </div>
        </form>
      ))}
      {promotions.length === 0 && <p className="text-sm text-slate-500">No promotions are configured.</p>}
    </>
  );
}
