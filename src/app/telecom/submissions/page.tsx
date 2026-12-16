import { ComingSoon, FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { parseProviderFilter } from "@/lib/telecom/config";

export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  return (
    <>
      <PageHeader title="Partner Submissions" subtitle="Submit to Harsimran Singh, admin approval required" />
      <FilterNote filter={filter} />
      <ComingSoon phase="Phase 5">Customer submissions with consent, admin approval and duplicate prevention.</ComingSoon>
    </>
  );
}
