import ProviderLogo from "@/components/telecom/ProviderLogo";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter, TELECOM_PROVIDERS } from "@/lib/telecom/config";
import { MOCK_PIPELINE_COUNTS } from "@/lib/telecom/mock-data";
import { TELECOM_PIPELINE_STAGES, TELECOM_STAGE_LABELS } from "@/lib/telecom/pipeline";

// Sales pipeline per provider. Contains NO commission or earnings data, so it
// is safe for every telecom user. Partner commission lives on the admin-only
// Commission Dashboard.
export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  const providers = (["bell", "rogers"] as const).filter((p) => filter === "all" || filter === p);
  return (
    <>
      <PageHeader title="Sales Pipeline" subtitle="Pipeline tracked per provider · sample data" />
      <FilterNote filter={filter} />
      <div className="grid gap-6 lg:grid-cols-2">
        {providers.map((p) => {
          const counts = MOCK_PIPELINE_COUNTS[p];
          return (
            <section key={p} className="rounded-xl border bg-white" style={{ borderColor: TELECOM_PROVIDERS[p].accent }}>
              <div className="px-4 py-3" style={{ backgroundColor: TELECOM_PROVIDERS[p].accentSoft }}>
                <ProviderLogo provider={p} showName />
              </div>
              <ul className="space-y-1 p-4 text-sm">
                {TELECOM_PIPELINE_STAGES.map((s) => (
                  <li key={s} className="flex justify-between">
                    <span>{TELECOM_STAGE_LABELS[s]}</span>
                    <span className="tabular-nums font-medium">{counts[s] ?? 0}</span>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
