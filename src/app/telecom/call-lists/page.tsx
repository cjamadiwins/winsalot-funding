import { ComingSoon, FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter } from "@/lib/telecom/config";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  return (
    <>
      <PageHeader title="Telecom Call Lists" subtitle="Separate from client campaign call lists" />
      <FilterNote filter={filter} />
      <ComingSoon phase="Phase 2">Telecom call lists, scripts and Do Not Contact / overlap checks.</ComingSoon>
    </>
  );
}
