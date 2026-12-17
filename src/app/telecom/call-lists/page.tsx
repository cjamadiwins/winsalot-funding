import ProviderLogo from "@/components/telecom/ProviderLogo";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { parseProviderFilter } from "@/lib/telecom/config";
import { statsScopeFor, type StatsScope } from "@/lib/telecom/stats";
import type { ProviderKey } from "@/lib/telecom/catalogue";

type Row = { name: string; provider: ProviderKey; leads: number | null };

// Call lists are the existing Lead Gen campaigns an admin has linked to Bell or
// Rogers. Real lead counts only; call and DNC figures show a dash until those
// per-campaign figures are connected.
async function loadRows(scope: StatsScope): Promise<Row[]> {
  const db = getSupabaseAdmin();
  const { data: links, error } = await db.from("telecom_campaign_links").select("campaign_id, provider");
  if (error || !links?.length) return [];
  const ids = links.map((l) => l.campaign_id as string);
  const { data: camps } = await db.from("leadgen_campaigns").select("id, name").in("id", ids);
  const names = new Map((camps ?? []).map((c) => [c.id as string, c.name as string]));
  return Promise.all(
    links.map(async (l) => {
      const lq = db.from("leadgen_leads").select("id", { count: "exact", head: true }).eq("campaign_id", l.campaign_id);
      const { count, error: e } = await (scope ? lq.eq("assigned_agent_id", scope.agentId) : lq);
      return { name: names.get(l.campaign_id as string) ?? "Campaign", provider: l.provider as ProviderKey, leads: e ? null : (count ?? 0) };
    }),
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  const access = await requireTelecomUser();
  const rows = (await loadRows(statsScopeFor(access))).filter((r) => filter === "all" || r.provider === filter);
  return (
    <>
      <PageHeader title="Telecom Call Lists" subtitle="Separate from client campaign call lists" />
      <FilterNote filter={filter} />
      <p className="mb-4 text-xs text-slate-600">Leads on the Do Not Contact list are excluded automatically using the CRM&apos;s existing suppression list.</p>
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">List</th><th className="px-4 py-2">Provider</th><th className="px-4 py-2 text-right">Leads</th><th className="px-4 py-2 text-right">Called</th><th className="px-4 py-2 text-right">DNC excluded</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name + r.provider} className="border-t">
                <td className="px-4 py-2 font-medium">{r.name}</td>
                <td className="px-4 py-2"><ProviderLogo provider={r.provider} size="sm" /></td>
                <td className="px-4 py-2 text-right tabular-nums">{r.leads ?? "—"}</td>
                <td className="px-4 py-2 text-right tabular-nums">—</td>
                <td className="px-4 py-2 text-right tabular-nums">—</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">0 call lists. Link a Lead Generation campaign to Bell or Rogers to see it here.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
