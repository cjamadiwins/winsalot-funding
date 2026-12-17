import Notice from "@/components/telecom/Notice";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomAdmin } from "@/lib/telecom-auth";
import { DEFAULT_PARTNER_SETTINGS } from "@/lib/telecom/partner";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { savePartnerEmailsAction, setCampaignLinkAction } from "../actions";

// ADMIN ONLY. Who approved referrals are forwarded to, per provider. A blank
// address means that provider cannot be forwarded (it never falls back to the
// other provider's inbox).
export default async function Page({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireTelecomAdmin();
  const sp = await searchParams;
  const db = await createSupabaseServerClient();
  const { data } = await db.from("telecom_settings").select("partner_name, partner_company, partner_email_bell, partner_email_rogers").eq("id", true).maybeSingle();
  const s = DEFAULT_PARTNER_SETTINGS;
  // Existing Lead Gen campaigns, and which of them are linked to Bell or Rogers.
  const admin = getSupabaseAdmin();
  const { data: campaigns } = await admin.from("leadgen_campaigns").select("id, name").order("name").limit(300);
  const { data: links } = await admin.from("telecom_campaign_links").select("campaign_id, provider");
  const linkOf = new Map((links ?? []).map((l) => [l.campaign_id as string, l.provider as string]));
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

      <section className="mt-6 max-w-xl rounded-xl border bg-white p-4 text-sm">
        <h2 className="mb-1 text-sm font-semibold">Telecom campaigns</h2>
        <p className="mb-3 text-xs text-slate-500">Leads in a campaign linked here show a &quot;Prepare &amp; Send Quote&quot; button on the lead page. Linking changes nothing else about the campaign. Leave a campaign on &quot;Not telecom&quot; to keep its lead pages exactly as they are.</p>
        {links === null && <p className="mb-2 text-xs text-amber-800">Campaign links are not available yet (database setup pending).</p>}
        <ul className="space-y-2">
          {(campaigns ?? []).map((c) => (
            <li key={c.id as string}>
              <form action={setCampaignLinkAction} className="flex items-center gap-2">
                <input type="hidden" name="campaignId" value={c.id as string} />
                <span className="min-w-0 flex-1 truncate">{c.name as string}</span>
                <select name="provider" defaultValue={linkOf.get(c.id as string) ?? "none"} aria-label={`Telecom provider for ${c.name as string}`} className="rounded-md border px-2 py-1">
                  <option value="none">Not telecom</option><option value="bell">Bell</option><option value="rogers">Rogers</option>
                </select>
                <button className="rounded-md border px-2 py-1 text-xs">Save</button>
              </form>
            </li>
          ))}
          {(campaigns ?? []).length === 0 && <li className="text-xs text-slate-500">No campaigns found.</li>}
        </ul>
      </section>
    </>
  );
}
