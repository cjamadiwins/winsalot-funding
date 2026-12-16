import QuoteBuilder from "@/components/telecom/QuoteBuilder";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter } from "@/lib/telecom/config";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  return (
    <>
      <PageHeader title="Customer Quotations" subtitle="Bell, Rogers or side-by-side comparison · sample prices" />
      <FilterNote filter={filter} />
      <QuoteBuilder initialMode={filter === "all" ? "compare" : filter} />
    </>
  );
}
