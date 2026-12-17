import ProviderLogo from "@/components/telecom/ProviderLogo";
import SubmitOrderButton from "@/components/telecom/SubmitOrderButton";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter, TELECOM_PROVIDERS } from "@/lib/telecom/config";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { loadProviderStats, showCount, statsScopeFor } from "@/lib/telecom/stats";
import { ORDER_STATUSES, ORDER_STATUS_LABELS } from "@/lib/telecom/order";
import { TELECOM_PIPELINE_STAGES, TELECOM_STAGE_LABELS } from "@/lib/telecom/pipeline";

// Sales pipeline per provider. Contains NO commission or earnings data, so it
// is safe for every telecom user. Partner commission lives on the admin-only
// Commission Dashboard.
export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  const access = await requireTelecomUser();
  const scope = statsScopeFor(access);
  const providers = (["bell", "rogers", "telus"] as const).filter((p) => filter === "all" || filter === p);
  const db = getSupabaseAdmin();
  const stats = Object.fromEntries(await Promise.all(providers.map(async (p) => [p, await loadProviderStats(db, p, scope)] as const)));
  // Order counts per tracking status (counts only; null = orders table not set up yet).
  const orderCounts = Object.fromEntries(await Promise.all(providers.map(async (p) => {
    const oq = db.from("telecom_orders").select("status").eq("provider", p).eq("is_test", false).limit(5000);
    const { data, error } = await (scope ? oq.eq("submitted_by", scope.agentId) : oq);
    if (error) return [p, null] as const;
    const c: Record<string, number> = {};
    for (const r of data ?? []) c[r.status as string] = (c[r.status as string] ?? 0) + 1;
    return [p, c] as const;
  })));
  return (
    <>
      <PageHeader title="Sales Pipeline" subtitle="Pipeline tracked per provider">
        <SubmitOrderButton href={`/telecom/orders/new${filter === "all" ? "" : `?provider=${filter}`}`} />
      </PageHeader>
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
              <div className="border-t px-4 py-3" data-order-tracking={p}>
                <div className="mb-1 flex items-center justify-between text-xs font-semibold uppercase text-slate-500"><span>Orders</span><a href={`/telecom/orders?provider=${p}`} className="normal-case text-blue-800 underline">View all</a></div>
                <ul className="space-y-1 text-sm">
                  {ORDER_STATUSES.map((s) => <li key={s} className="flex justify-between"><span>{ORDER_STATUS_LABELS[s]}</span><span className="tabular-nums font-medium">{showCount(orderCounts[p] ? (orderCounts[p]![s] ?? 0) : null)}</span></li>)}
                </ul>
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
