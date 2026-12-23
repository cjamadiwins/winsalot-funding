import ProviderLogo from "@/components/telecom/ProviderLogo";
import { TELECOM_CREDIT_BANNER_TIMING, TELECOM_CREDIT_BANNERS, TELECOM_LANDLINE_CREDIT_BANNER, TELECOM_PROVIDERS } from "@/lib/telecom/config";
import { type Promotion } from "@/lib/telecom/promotions";
import type { ProviderKey } from "@/lib/telecom/catalogue";

function bannerAmount(cents: number): string {
  return `CA$${(cents / 100).toLocaleString("en-CA", { maximumFractionDigits: 0 })}`;
}

// Green promotional credit banner, identical in style for Bell and Rogers.
// Bell: the $350 catalogue credit on Ontario Bell Business Internet packages
// (Alberta and British Columbia have no Bell credit; the quote builder hides it there).
// Rogers: the active Rogers promotion (hidden if an admin switched it off).
// Display only: the credit itself is applied by the quote engine, never here.
export default function PromotionBanner({ provider, promotions, asOf }: { provider: ProviderKey; promotions: Promotion[]; asOf: string }) {
  const meta = TELECOM_PROVIDERS[provider];
  if (provider === "telus" || provider === "telusmobility") return null; // no TELUS credit is offered; Bell/Rogers credits never apply
  const cfg = TELECOM_CREDIT_BANNERS[provider];
  let cents: number = cfg.amountCents;
  if (provider === "rogers") {
    const promo = promotions.find((p) => p.active && p.provider === "rogers" && (!p.expiresOn || p.expiresOn >= asOf));
    if (!promo) return null;
    cents = promo.amountCents;
  }
  return (
    <div className="mb-4 rounded-xl border-2 border-emerald-600 bg-emerald-50 p-4" data-credit-banner={provider}>
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-emerald-900">
        <ProviderLogo provider={provider} />
        <span>{meta.name}</span>
      </div>
      <div className="text-2xl font-bold text-emerald-700">{bannerAmount(cents)} Bill Credit</div>
      <p className="mt-1 text-sm text-emerald-900">{TELECOM_CREDIT_BANNER_TIMING}</p>
      <p className="text-sm font-medium text-emerald-900">{cfg.qualifier}</p>
    </div>
  );
}

// Bell Business Landline: CA$150 one-time bill credit on the second invoice.
// Same green banner as the internet credits; never deducted from the monthly price.
export function LandlineCreditBanner() {
  const meta = TELECOM_PROVIDERS.bell;
  return (
    <div className="mb-4 rounded-xl border-2 border-emerald-600 bg-emerald-50 p-4" data-credit-banner="bell-landline">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-emerald-900">
        <ProviderLogo provider="bell" />
        <span>{meta.name}</span>
      </div>
      <div className="text-2xl font-bold text-emerald-700">{bannerAmount(TELECOM_LANDLINE_CREDIT_BANNER.amountCents)} One-Time Bill Credit</div>
      <p className="mt-1 text-sm text-emerald-900">{TELECOM_CREDIT_BANNER_TIMING}</p>
      <p className="text-sm font-medium text-emerald-900">{TELECOM_LANDLINE_CREDIT_BANNER.qualifier}</p>
    </div>
  );
}
