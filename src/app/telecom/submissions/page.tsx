import ProviderLogo from "@/components/telecom/ProviderLogo";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { TELECOM_PARTNER_NAME, parseProviderFilter } from "@/lib/telecom/config";
import { MOCK_SUBMISSIONS } from "@/lib/telecom/mock-data";
import { REFERRAL_MILESTONES, REFERRAL_MILESTONE_LABELS } from "@/lib/telecom/submission";

const LABEL: Record<string, string> = {
  draft: "Draft", pending_approval: "Awaiting admin approval", approved: "Approved", sent: "Sent to partner", rejected: "Rejected", partner_responded: "Partner responded",
};

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  // The commission-payment milestone is Winsalot revenue information: admins only.
  const { level } = await requireTelecomUser();
  const milestones = REFERRAL_MILESTONES.filter((m) => m !== "commission_paid" || level === "admin");
  const rows = MOCK_SUBMISSIONS.filter((r) => filter === "all" || r.provider === filter);
  return (
    <>
      <PageHeader title="Partner Submissions" subtitle={`Submit to ${TELECOM_PARTNER_NAME} · admin approval required · sample data`} />
      <FilterNote filter={filter} />
      <p className="mb-4 text-xs text-slate-600">A submission needs recorded customer consent, the quotation PDF and admin approval before anything is emailed. Duplicate customers are blocked per provider. After sending, the sale confirmation, installation (and, for admins, payment) dates are recorded in order.</p>
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">Ref</th><th className="px-4 py-2">Provider</th><th className="px-4 py-2">Business</th><th className="px-4 py-2">City</th><th className="px-4 py-2">Quote</th><th className="px-4 py-2">Status</th>{milestones.map((m) => <th key={m} className="px-4 py-2">{REFERRAL_MILESTONE_LABELS[m]}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.ref} className="border-t">
                <td className="px-4 py-2 font-mono text-xs">{r.ref}</td>
                <td className="px-4 py-2"><ProviderLogo provider={r.provider} size="sm" /></td>
                <td className="px-4 py-2">{r.business}</td>
                <td className="px-4 py-2">{r.city}</td>
                <td className="px-4 py-2 font-mono text-xs">{r.quoteRef}</td>
                <td className="px-4 py-2">{LABEL[r.status]}</td>
                {milestones.map((m) => <td key={m} className="px-4 py-2 text-xs tabular-nums">{r.milestones[m] ?? "-"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
