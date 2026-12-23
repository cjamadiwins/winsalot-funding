import ProviderLogo from "@/components/telecom/ProviderLogo";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { displaySorted, formatCents, isOffered, isProvinceOnStandby, MOCK_CATALOGUE, type CatalogueItem } from "@/lib/telecom/catalogue";
import PromotionBanner, { LandlineCreditBanner } from "@/components/telecom/PromotionBanner";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { loadPromotions } from "@/lib/telecom/promotions-store";
import { parseProviderFilter, TELECOM_PROVIDERS } from "@/lib/telecom/config";

function Unconfirmed({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800" title="Not yet confirmed - never applied to quotes">
      {children}
    </span>
  );
}

function termCell(i: CatalogueItem) {
  if (i.termMonths == null) return i.termConfirmed ? <>No term</> : <Unconfirmed>Term TBC</Unconfirmed>;
  return i.termConfirmed ? <>{i.termMonths} mo</> : <Unconfirmed>{i.termMonths} mo (TBC)</Unconfirmed>;
}
function creditCell(i: CatalogueItem) {
  if (i.signupCreditCents == null) return <span className="text-slate-400">-</span>;
  const label = `${formatCents(i.signupCreditCents)}${i.creditMonth === 2 ? " on 2nd invoice" : i.creditMonth ? ` in month ${i.creditMonth}` : ""}`;
  return i.creditConfirmed ? <>{label}</> : <Unconfirmed>{label} (TBC)</Unconfirmed>;
}
function spec(i: CatalogueItem) {
  if (i.kind === "internet" && i.speedText) return i.speedText;
  if (i.kind === "internet") return `${i.speedMbps} Mbps${i.area ? ` · ${i.area === "fttb" ? "FTTB" : "non-FTTB"}` : ""}`;
  if (i.features?.length) return i.features.map((f) => f.text).join(" · ");
  if (i.kind === "mobility") return i.dataGb == null ? "Unlimited data" : `${i.dataGb} GB`;
  return "Business line";
}

// Read-only for now: shows the MOCK catalogue. Admin editing and DB storage
// arrive once the telecom tables are approved and migrated.
export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string }> }) {
  const filter = parseProviderFilter((await searchParams).provider);
  await requireTelecomUser();
  const promotions = await loadPromotions(getSupabaseAdmin());
  const today = new Date().toISOString().slice(0, 10);
  const providers = (["bell", "rogers", "telus", "telusmobility"] as const).filter((p) => filter === "all" || filter === p);
  return (
    <>
      <PageHeader title="Pricing Catalogue" subtitle="CAD, before tax · 36-month commitment on Business Internet packages; Rogers Mobility plans have no term; TELUS plans: no term, credit or installation fee until confirmed" />
      <FilterNote filter={filter} />
      <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        Items marked TBC are unconfirmed and are never applied to a quote. Taxes: {MOCK_CATALOGUE.settings.priceTaxTreatmentConfirmed ? "" : "tax treatment unconfirmed (shown as pre-tax)."}
      </p>
      {providers.map((p) => {
        const items = displaySorted(MOCK_CATALOGUE.items).filter((i) => i.provider === p && i.active && isOffered(i));
        return (
          <section key={p} className="mb-6 overflow-hidden rounded-xl border bg-white" style={{ borderColor: TELECOM_PROVIDERS[p].accent }}>
            <div className="flex items-center gap-2 px-4 py-3" style={{ backgroundColor: TELECOM_PROVIDERS[p].accentSoft }}>
              <ProviderLogo provider={p} showName />
            </div>
            <div className="px-4 pt-3">
              <PromotionBanner provider={p} promotions={promotions} asOf={today} />
              {p === "bell" && <LandlineCreditBanner />}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Product</th><th className="px-4 py-2">Type</th><th className="px-4 py-2">Spec</th>
                    <th className="px-4 py-2">Provinces</th><th className="px-4 py-2 text-right">Monthly</th>
                    <th className="px-4 py-2">Term</th><th className="px-4 py-2">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.id} className="border-t">
                      <td className="px-4 py-2 font-medium">{i.name}{i.line === "xfinity" && <span className="block text-[10px] font-normal text-slate-500">Rogers Xfinity Residential (AB/BC) · {formatCents(i.monthlyCents - (i.crossSellDiscountCents ?? 0))} with cross-sell · {formatCents(i.shippingFeeCents ?? 0)} one-time shipping</span>}</td>
                      <td className="px-4 py-2 capitalize">{i.kind}</td>
                      <td className="px-4 py-2">{spec(i)}</td>
                      <td className="px-4 py-2">
                        {i.provincesConfirmed ? i.provinces.join(", ") : <Unconfirmed>{i.provinces.join(", ")} (TBC)</Unconfirmed>}
                        {i.provinces.every((c) => isProvinceOnStandby(MOCK_CATALOGUE, c)) && (
                          <span className="ml-1 rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800" title="Pricing loaded; an admin must activate this province before quoting">standby</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{formatCents(i.monthlyCents)}{i.regularMonthlyCents ? <div className="text-xs text-slate-500">regular <s>{formatCents(i.regularMonthlyCents)}</s></div> : null}</td>
                      <td className="px-4 py-2">{termCell(i)}</td>
                      <td className="px-4 py-2">{creditCell(i)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
