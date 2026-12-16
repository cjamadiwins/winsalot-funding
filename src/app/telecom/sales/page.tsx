import ProviderLogo from "@/components/telecom/ProviderLogo";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { summarizeCommissions } from "@/lib/telecom/commission";
import { parseProviderFilter, TELECOM_PROVIDERS } from "@/lib/telecom/config";
import { MOCK_COMMISSION_ENTRIES, MOCK_PIPELINE_COUNTS } from "@/lib/telecom/mock-data";
import { TELECOM_PIPELINE_STAGES, TELECOM_STAGE_LABELS } from "@/lib/telecom/pipeline";
import { formatCents } from "@/lib/telecom/catalogue";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  const providers = (["bell", "rogers"] as const).filter((p) => filter === "all" || filter === p);
  const totals = summarizeCommissions(MOCK_COMMISSION_ENTRIES);
  return (
    <>
      <PageHeader title="Sales & Commissions" subtitle="Pipeline and commissions, tracked per provider · sample data" />
      <FilterNote filter={filter} />
      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        Sample figures for layout review only. Commission rates are admin-configured and not set yet, so no real amounts exist.
      </p>
      <div className="grid gap-6 lg:grid-cols-2">
        {providers.map((p) => {
          const accent = TELECOM_PROVIDERS[p].accent;
          const counts = MOCK_PIPELINE_COUNTS[p];
          const t = totals.byProvider[p];
          return (
            <section key={p} className="rounded-xl border bg-white" style={{ borderColor: accent }}>
              <div className="px-4 py-3" style={{ backgroundColor: TELECOM_PROVIDERS[p].accentSoft }}>
                <ProviderLogo provider={p} showName />
              </div>
              <div className="p-4">
                <h2 className="mb-2 text-sm font-semibold text-slate-800">Pipeline</h2>
                <ul className="mb-4 space-y-1 text-sm">
                  {TELECOM_PIPELINE_STAGES.map((s) => (
                    <li key={s} className="flex justify-between">
                      <span>{TELECOM_STAGE_LABELS[s]}</span>
                      <span className="tabular-nums font-medium">{counts[s] ?? 0}</span>
                    </li>
                  ))}
                </ul>
                <h2 className="mb-2 text-sm font-semibold text-slate-800">Commissions</h2>
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  {(["expected", "earned", "received", "charged_back"] as const).map((k) => (
                    <div key={k} className="rounded-lg bg-slate-50 p-2">
                      <dt className="text-xs capitalize text-slate-500">{k.replace("_", " ")}</dt>
                      <dd className="tabular-nums font-semibold">{formatCents(t[k])}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-2 text-xs text-slate-500">Net received: {formatCents(t.netReceived)}</p>
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
