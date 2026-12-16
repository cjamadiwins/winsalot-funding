import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { DEFAULT_PARTNER_SETTINGS, resolvePartnerRecipient } from "@/lib/telecom/partner";
import { requireTelecomAdmin } from "@/lib/telecom-auth";

// ADMIN ONLY. Shows who approved referrals are forwarded to. Editing the
// address (and recording the Rogers recipient) saves to telecom_settings once
// the proposed tables are approved; until then this shows the configured defaults.
export default async function Page() {
  await requireTelecomAdmin();
  const s = DEFAULT_PARTNER_SETTINGS;
  return (
    <>
      <PageHeader title="Partner Settings" subtitle="Admin only · who approved referrals are forwarded to" />
      <section className="max-w-xl rounded-xl border bg-white p-4 text-sm">
        <dl className="grid grid-cols-3 gap-y-2">
          <dt className="text-slate-500">Partner</dt><dd className="col-span-2">{s.partnerTitle} {s.partnerName}</dd>
          <dt className="text-slate-500">Company</dt><dd className="col-span-2">{s.company}</dd>
          <dt className="text-slate-500">Bell referrals go to</dt><dd className="col-span-2">{resolvePartnerRecipient(s, "bell") ?? "Not configured"}</dd>
          <dt className="text-slate-500">Rogers referrals go to</dt>
          <dd className="col-span-2">{resolvePartnerRecipient(s, "rogers") ?? <span className="text-amber-800">Not configured - Rogers referrals cannot be forwarded until an admin confirms the recipient.</span>}</dd>
        </dl>
        <p className="mt-4 text-xs text-slate-500">Referral emails contain customer and plan details only - never commission rates or financial information. Each referral needs recorded customer consent and admin approval, and duplicates are blocked.</p>
      </section>
    </>
  );
}
