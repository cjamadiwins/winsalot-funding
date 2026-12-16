import { ComingSoon, FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter } from "@/lib/telecom/config";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  return (
    <>
      <PageHeader title="Pricing Catalogue" subtitle="Admin-editable, CAD" />
      <FilterNote filter={filter} />
      <ComingSoon phase="Phase 3">Admin-editable pricing, terms, credits, taxes and availability, with an audit trail. Unconfirmed commercial conditions stay flagged.</ComingSoon>
    </>
  );
}
