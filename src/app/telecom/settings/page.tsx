import Notice from "@/components/telecom/Notice";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomAdmin } from "@/lib/telecom-auth";
import { DEFAULT_PARTNER_SETTINGS } from "@/lib/telecom/partner";
import { savePartnerEmailsAction } from "../actions";

// ADMIN ONLY. Who approved referrals are forwarded to, per provider. A blank
// address means that provider cannot be forwarded (it never falls back to the
// other provider's inbox).
export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireTelecomAdmin();
  const sp = await searchParams;
  const db = await createSupabaseServerClient();
  const { data } = await db.from("telecom_settings").select("partner_name, partner_company, partner_email_bell, partner_email_rogers").eq("id", true).maybeSingle();
  const s = DEFAULT_PARTNER_SETTINGS;
  return (
    <>
      <PageHeader title="Partner Settings" subtitle="Admin only · who approved referrals are forwarded to" />
      <Notice ok={sp.ok} error={sp.error} />
      <section className="max-w-xl rounded-xl border bg-white p-4 text-sm">
        <dl className="mb-4 grid grid-cols-3 gap-y-2">
          <dt className="text-slate-500">Partner</dt><dd className="col-span-2">{s.partnerTitle} {(data?.partner_name as string) || s.partnerName}</dd>
          <dt className="text-slate-500">Company</dt><dd className="col-span-2">{(data?.partner_company as string) || s.company}</dd>
        </dl>
        <form action={savePartnerEmailsAction} className="space-y-3">
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Bell referrals go to</span>
            <input name="bell" type="email" defaultValue={(data?.partner_email_bell as string) ?? ""} className="w-full rounded-md border px-2 py-1.5" /></label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Rogers referrals go to</span>
            <input name="rogers" type="email" defaultValue={(data?.partner_email_rogers as string) ?? ""} className="w-full rounded-md border px-2 py-1.5" /></label>
          <p className="text-xs text-slate-500">Leave an address blank to block referrals for that provider.</p>
          <button className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white">Save</button>
        </form>
        <p className="mt-4 text-xs text-slate-500">Referral emails contain customer and plan details only - never commission rates or financial information. Each referral needs recorded customer consent and admin approval, and duplicates are blocked.</p>
      </section>
    </>
  );
}
