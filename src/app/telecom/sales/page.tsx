import { ComingSoon, FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter } from "@/lib/telecom/config";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  return (
    <>
      <PageHeader title="Sales & Commissions" subtitle="Pipeline and commissions, tracked per provider" />
      <FilterNote filter={filter} />
      <ComingSoon phase="Phase 6">Telecom sales pipeline, configurable commissions and agent incentives.</ComingSoon>
    </>
  );
}
