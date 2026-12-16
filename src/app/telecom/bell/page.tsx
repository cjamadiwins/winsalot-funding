import ProviderCampaign from "@/components/telecom/ProviderCampaign";
import { PageHeader } from "@/components/telecom/TelecomPageParts";

export default function BellPage() {
  return (
    <>
      <PageHeader title="Bell Business" subtitle="Provider campaign workspace" />
      <ProviderCampaign provider="bell" />
    </>
  );
}
