import ProviderLogo from "@/components/telecom/ProviderLogo";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter } from "@/lib/telecom/config";
import { MOCK_CALL_LISTS } from "@/lib/telecom/mock-data";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  const rows = MOCK_CALL_LISTS.filter((r) => filter === "all" || r.provider === filter);
  return (
    <>
      <PageHeader title="Telecom Call Lists" subtitle="Separate from client campaign call lists · sample data" />
      <FilterNote filter={filter} />
      <p className="mb-4 text-xs text-slate-600">Leads on the Do Not Contact list are excluded automatically using the CRM&apos;s existing suppression list.</p>
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">List</th><th className="px-4 py-2">Provider</th><th className="px-4 py-2">Province</th><th className="px-4 py-2 text-right">Leads</th><th className="px-4 py-2 text-right">Called</th><th className="px-4 py-2 text-right">DNC excluded</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-t">
                <td className="px-4 py-2 font-medium">{r.name}</td>
                <td className="px-4 py-2"><ProviderLogo provider={r.provider} size="sm" /></td>
                <td className="px-4 py-2">{r.province}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.leads}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.called}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.dncExcluded}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
