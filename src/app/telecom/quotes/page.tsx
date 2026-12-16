import { ComingSoon, FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter } from "@/lib/telecom/config";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  return (
    <>
      <PageHeader title="Customer Quotations" subtitle="Bell, Rogers or side-by-side comparison" />
      <FilterNote filter={filter} />
      <ComingSoon phase="Phase 4">Quote builder with provincial filtering, comparison, taxes, credits and branded PDFs.</ComingSoon>
    </>
  );
}
