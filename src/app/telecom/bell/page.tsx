import { ComingSoon, PageHeader, ProviderBand } from "@/components/telecom/TelecomPageParts";
import { TELECOM_PROVIDERS } from "@/lib/telecom/config";

export default function BellPage() {
  return (
    <>
      <PageHeader title="Bell Business" subtitle="Provider campaign workspace" />
      <ProviderBand provider="bell" subtitle={TELECOM_PROVIDERS.bell.tagline} />
      <div className="grid gap-4 md:grid-cols-3">
        <ComingSoon phase="Phase 2">Campaign statistics for Bell Business only.</ComingSoon>
        <ComingSoon phase="Phase 6">Separate sales pipeline for Bell Business.</ComingSoon>
        <ComingSoon phase="Phase 6">Separate commission reporting for Bell Business.</ComingSoon>
      </div>
    </>
  );
}
