import Link from "next/link";
import { ProviderBand } from "./TelecomPageParts";
import { formatCents } from "@/lib/telecom/catalogue";
import { summarizeCommissions } from "@/lib/telecom/commission";
import { TELECOM_PROVIDERS, type TelecomProviderKey } from "@/lib/telecom/config";
import { MOCK_COMMISSION_ENTRIES, MOCK_PIPELINE_COUNTS } from "@/lib/telecom/mock-data";
import { TELECOM_PIPELINE_STAGES, TELECOM_STAGE_LABELS } from "@/lib/telecom/pipeline";

// One provider's campaign workspace. Statistics are scoped to this provider only.
export default function ProviderCampaign({ provider }: { provider: TelecomProviderKey }) {
  const p = TELECOM_PROVIDERS[provider];
  const counts = MOCK_PIPELINE_COUNTS[provider];
  const total = TELECOM_PIPELINE_STAGES.reduce((n, s) => n + (counts[s] ?? 0), 0);
  const comm = summarizeCommissions(MOCK_COMMISSION_ENTRIES).byProvider[provider];
  const links = [
    { label: "Pricing", href: `/telecom/pricing?provider=${provider}` },
    { label: "Build a quote", href: `/telecom/quotes?provider=${provider}` },
    { label: "Call lists", href: `/telecom/call-lists?provider=${provider}` },
    { label: "Submissions", href: `/telecom/submissions?provider=${provider}` },
    { label: "Sales & commissions", href: `/telecom/sales?provider=${provider}` },
  ];
  return (
    <>
      <ProviderBand provider={provider} subtitle={p.tagline} />
      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Sample statistics for layout review only.</p>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Leads in pipeline" value={String(total)} accent={p.accent} />
        <Stat label="Quotes sent" value={String(counts.quote_sent ?? 0)} accent={p.accent} />
        <Stat label="Net commission received" value={formatCents(comm.netReceived)} accent={p.accent} />
      </div>
      <h2 className="mb-2 text-sm font-semibold text-slate-800">Pipeline</h2>
      <div className="mb-6 flex flex-wrap gap-2">
        {TELECOM_PIPELINE_STAGES.map((s) => (
          <span key={s} className="rounded-full border px-3 py-1 text-xs" style={{ borderColor: p.accent }}>
            {TELECOM_STAGE_LABELS[s]}: <b>{counts[s] ?? 0}</b>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {links.map((l) => (
          <Link key={l.href} href={l.href} prefetch={false} className="rounded-md px-3 py-1.5 text-sm font-medium text-white" style={{ backgroundColor: p.accent }}>
            {l.label}
          </Link>
        ))}
      </div>
    </>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <div className="rounded-xl border bg-white p-4" style={{ borderTop: `4px solid ${accent}` }}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-2xl font-bold tabular-nums">{value}</div>
    </div>
  );
}
