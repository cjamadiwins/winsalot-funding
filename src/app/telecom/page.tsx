import Link from "next/link";
import ProviderLogo from "@/components/telecom/ProviderLogo";
import { ComingSoon, FilterNote, PageHeader, ProvinceFocus } from "@/components/telecom/TelecomPageParts";
import {
  TELECOM_CAMPAIGN_CATEGORY, TELECOM_CAMPAIGN_OWNER, TELECOM_NOT_DEALER_NOTICE, TELECOM_PARTNER_NAME,
  TELECOM_PROVIDERS, parseProviderFilter, type TelecomProviderKey,
} from "@/lib/telecom/config";

export default async function TelecomOverviewPage({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  const shown = (filter === "all" ? ["bell", "rogers"] : [filter]) as TelecomProviderKey[];
  return (
    <>
      <PageHeader title="Telecom Overview" subtitle={`${TELECOM_CAMPAIGN_CATEGORY} - owned by ${TELECOM_CAMPAIGN_OWNER}, partner contact ${TELECOM_PARTNER_NAME}`} />
      <FilterNote filter={filter} />
      <div className="mb-6"><ProvinceFocus /></div>
      <div className="mb-6 grid gap-4 md:grid-cols-2">
        {shown.map((key) => {
          const p = TELECOM_PROVIDERS[key];
          return (
            <Link key={key} href={p.href} prefetch={false} className="block rounded-xl border-2 bg-white p-5 shadow-sm transition hover:shadow-md" style={{ borderColor: p.accent }}>
              <div className="mb-3 flex items-center justify-between">
                <ProviderLogo provider={key} size="lg" />
                <span className="text-xs font-semibold" style={{ color: p.accent }}>Open campaign</span>
              </div>
              <div className="text-sm text-slate-600">{p.tagline}</div>
              <div className="mt-3 text-xs text-slate-500">Leads, pipeline and commissions are tracked separately for this provider.</div>
            </Link>
          );
        })}
      </div>
      <ComingSoon phase="Phase 2+">
        Campaign statistics, sales pipelines and commission reporting appear here once telecom data tables are approved and applied. Nothing is calculated or shown from existing client campaigns.
      </ComingSoon>
      <p className="mt-6 text-xs text-slate-500">{TELECOM_NOT_DEALER_NOTICE}</p>
    </>
  );
}
