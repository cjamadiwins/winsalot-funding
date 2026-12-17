import QuoteBuilder from "@/components/telecom/QuoteBuilder";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import ProviderLogo from "@/components/telecom/ProviderLogo";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { parseProviderFilter } from "@/lib/telecom/config";
import { syncQuoteEmailStatuses } from "@/lib/telecom/store";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  await requireTelecomUser();
  // Bring sent/delivered/opened up to date from the existing email log, then
  // list through the session client so an agent only sees their own quotes.
  await syncQuoteEmailStatuses(getSupabaseAdmin()).catch(() => undefined);
  const db = await createSupabaseServerClient();
  const { data: quotes } = await db.from("telecom_quotes").select("id, ref, mode, province, status, sent_at, next_follow_up_on, document, created_at").order("created_at", { ascending: false }).limit(50);
  const rows = (quotes ?? []).filter((q) => filter === "all" || q.mode === filter || q.mode === "compare");
  return (
    <>
      <PageHeader title="Customer Quotations" subtitle="Bell, Rogers or side-by-side comparison" />
      <FilterNote filter={filter} />
      <QuoteBuilder initialMode={filter === "all" ? "compare" : filter} />
      <section className="mt-8 overflow-x-auto rounded-xl border bg-white">
        <h2 className="px-4 pt-3 text-sm font-semibold">Saved quotations</h2>
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">Ref</th><th className="px-4 py-2">For</th><th className="px-4 py-2">Customer</th><th className="px-4 py-2">Province</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Sent</th><th className="px-4 py-2">Next follow-up</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="px-4 py-6 text-center text-slate-500">No saved quotations yet.</td></tr>}
            {rows.map((q) => (
              <tr key={q.id as string} className="border-t">
                <td className="px-4 py-2 font-mono text-xs">{q.ref as string}</td>
                <td className="px-4 py-2">{q.mode === "compare" ? <span className="flex gap-1"><ProviderLogo provider="bell" size="sm" /><ProviderLogo provider="rogers" size="sm" /></span> : <ProviderLogo provider={q.mode as "bell" | "rogers"} size="sm" />}</td>
                <td className="px-4 py-2">{(q.document as { customer: { businessName: string } }).customer.businessName}</td>
                <td className="px-4 py-2">{q.province as string}</td>
                <td className="px-4 py-2 capitalize">{q.status as string}</td>
                <td className="px-4 py-2 text-xs tabular-nums">{q.sent_at ? (q.sent_at as string).slice(0, 10) : "-"}</td>
                <td className="px-4 py-2 text-xs tabular-nums">{(q.next_follow_up_on as string) ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
