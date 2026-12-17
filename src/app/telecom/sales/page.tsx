import ProviderLogo from "@/components/telecom/ProviderLogo";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter, TELECOM_PROVIDERS } from "@/lib/telecom/config";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { loadProviderStats, showCount } from "@/lib/telecom/stats";
import { TELECOM_PIPELINE_STAGES, TELECOM_STAGE_LABELS } from "@/lib/telecom/pipeline";

// Sales pipeline per provider. Contains NO commission or earnings data, so it
// is safe for every telecom user. Partner commission lives on the admin-only
// Commission Dashboard.
export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  await requireTelecomUser();
  const providers = (["bell", "rogers"] as const).filter((p) => filter === "all" || filter === p);
  const db = getSupabaseAdmin();
  const stats = Object.fromEntries(await Promise.all(providers.map(async (p) => [p, await loadProviderStats(db, p)] as const)));
  return (
    <>
      <PageHeader title="Sales Pipeline" subtitle="Pipeline tracked per provider" />
      <FilterNote filter={filter} />
      <div className="grid gap-6 lg:grid-cols-2">
        {providers.map((p) => {
          const counts = stats[p].stages;
          return (
            <section key={p} className="rounded-xl border bg-white" style={{ borderColor: TELECOM_PROVIDERS[p].accent }}>
              <div className="px-4 py-3" style={{ backgroundColor: TELECOM_PROVIDERS[p].accentSoft }}>
                <ProviderLogo provider={p} showName />
              </div>
              <ul className="space-y-1 p-4 text-sm">
                {TELECOM_PIPELINE_STAGES.map((s) => (
                  <li key={s} className="flex justify-between">
                    <span>{TELECOM_STAGE_LABELS[s]}</span>
                    <span className="tabular-nums font-medium">{showCount(counts[s])}</span>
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
