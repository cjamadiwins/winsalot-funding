import { ComingSoon, PageHeader, ProviderBand } from "@/components/telecom/TelecomPageParts";
import { TELECOM_PROVIDERS } from "@/lib/telecom/config";

export default function RogersPage() {
  return (
    <>
      <PageHeader title="Rogers Business" subtitle="Provider campaign workspace" />
      <ProviderBand provider="rogers" subtitle={TELECOM_PROVIDERS.rogers.tagline} />
      <div className="grid gap-4 md:grid-cols-3">
        <ComingSoon phase="Phase 2">Campaign statistics for Rogers Business only.</ComingSoon>
        <ComingSoon phase="Phase 6">Separate sales pipeline for Rogers Business.</ComingSoon>
        <ComingSoon phase="Phase 6">Separate commission reporting for Rogers Business.</ComingSoon>
      </div>
    </>
  );
}
