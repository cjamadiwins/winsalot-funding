import ProviderCampaign from "@/components/telecom/ProviderCampaign";
import { PageHeader } from "@/components/telecom/TelecomPageParts";

export default function RogersPage() {
  return (
    <>
      <PageHeader title="Rogers Business" subtitle="Provider campaign workspace" />
      <ProviderCampaign provider="rogers" />
    </>
  );
}
