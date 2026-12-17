import { TELECOM_PROVIDERS } from "@/lib/telecom/config";
import { promotionNotice, type Promotion } from "@/lib/telecom/promotions";
import type { ProviderKey } from "@/lib/telecom/catalogue";

// Highlights a provider's active promotions (the Rogers CA$600 bill credit).
// Always shows the cautious "bill credit - not cash back" wording and whether
// eligibility has been confirmed. Renders nothing for a provider with no promotion.
export default function PromotionBanner({ provider, promotions, asOf }: { provider: ProviderKey; promotions: Promotion[]; asOf: string }) {
  const meta = TELECOM_PROVIDERS[provider];
  // Shown to staff in every province (the quote builder applies the province/plan filters).
  const items = promotions.filter((p) => p.active && p.provider === provider && (!p.expiresOn || p.expiresOn >= asOf));
  if (!items.length) return null;
  return (
    <div className="mb-4 space-y-2">
      {items.map((p) => {
        const n = promotionNotice(p);
        return (
          <div key={p.id} className="rounded-xl border-2 p-4" style={{ borderColor: meta.accent, backgroundColor: meta.accentSoft }}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-lg font-bold" style={{ color: meta.accent }}>{n.headline}</span>
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${n.confirmed ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"}`}>
                {n.confirmed ? "Eligibility confirmed" : "Eligibility to be confirmed"}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-700">{n.detail}</p>
            <p className="mt-1 text-xs text-slate-500">
              {p.provinces.length ? `Provinces: ${p.provinces.join(", ")}` : "All provinces"} · {p.planIds.length ? `Plans: ${p.planIds.join(", ")}` : "All Rogers internet plans"}
              {p.startsOn ? ` · from ${p.startsOn}` : ""}{p.expiresOn ? ` · until ${p.expiresOn}` : ""}
            </p>
          </div>
        );
      })}
    </div>
  );
}
