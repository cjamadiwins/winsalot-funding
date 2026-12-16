"use client";

import { useState } from "react";
import ProviderLogo from "./ProviderLogo";
import { formatCents, itemsFor, MOCK_CATALOGUE, quotableProvinces, type ProviderKey, type ProvinceCode } from "@/lib/telecom/catalogue";
import { buildQuote, type ProviderSelection, type QuoteMode } from "@/lib/telecom/quote-engine";
import { TELECOM_PROVIDERS } from "@/lib/telecom/config";

const TODAY = new Date().toISOString().slice(0, 10);
const PROVINCES: ProvinceCode[] = quotableProvinces(MOCK_CATALOGUE);

export default function QuoteBuilder({ initialMode = "compare" }: { initialMode?: QuoteMode }) {
  const [province, setProvince] = useState<ProvinceCode>("ON");
  const [mode, setMode] = useState<QuoteMode>(initialMode);
  const [sel, setSel] = useState<Record<ProviderKey, ProviderSelection>>({
    bell: { internetId: null, mobileLines: [], landlineQty: 0 },
    rogers: { internetId: null, mobileLines: [], landlineQty: 0 },
  });
  const [bill, setBill] = useState("");

  const providers: ProviderKey[] = mode === "compare" ? ["bell", "rogers"] : [mode];
  const update = (p: ProviderKey, patch: Partial<ProviderSelection>) => setSel((s) => ({ ...s, [p]: { ...s[p], ...patch } }));

  const result = (() => {
    const billCents = bill.trim() === "" ? null : Math.round(parseFloat(bill) * 100);
    return buildQuote(
      { province, mode, selections: sel, currentMonthlyBillCents: Number.isFinite(billCents) ? billCents : null, asOf: TODAY },
      MOCK_CATALOGUE,
    );
  })();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-4 rounded-xl border bg-white p-4">
        <label className="text-sm">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Province</span>
          <select value={province} onChange={(e) => setProvince(e.target.value as ProvinceCode)} className="rounded-md border px-2 py-1.5">
            {PROVINCES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <div className="text-sm">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Quote for</span>
          <div className="inline-flex overflow-hidden rounded-md border">
            {(["bell", "rogers", "compare"] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={`px-3 py-1.5 text-sm ${mode === m ? "bg-slate-900 text-white" : "bg-white"}`}>
                {m === "compare" ? "Side by side" : m === "bell" ? "Bell only" : "Rogers only"}
              </button>
            ))}
          </div>
        </div>
        <label className="text-sm">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Current monthly bill (CAD, tax incl.)</span>
          <input value={bill} onChange={(e) => setBill(e.target.value)} inputMode="decimal" placeholder="optional" className="w-40 rounded-md border px-2 py-1.5" />
        </label>
      </div>

      <div className={`grid gap-5 ${providers.length === 2 ? "lg:grid-cols-2" : ""}`}>
        {providers.map((p) => {
          const internet = itemsFor(MOCK_CATALOGUE, p, "internet", province, TODAY);
          const mobile = itemsFor(MOCK_CATALOGUE, p, "mobility", province, TODAY);
          const landline = itemsFor(MOCK_CATALOGUE, p, "landline", province, TODAY);
          const quote = result.quotes.find((q) => q.provider === p);
          const accent = TELECOM_PROVIDERS[p].accent;
          return (
            <section key={p} className="rounded-xl border bg-white" style={{ borderColor: accent }}>
              <div className="px-4 py-3" style={{ backgroundColor: TELECOM_PROVIDERS[p].accentSoft }}>
                <ProviderLogo provider={p} showName />
              </div>
              <div className="space-y-3 p-4 text-sm">
                {internet.length > 0 && (
                  <label className="block">
                    <span className="mb-1 block text-xs font-semibold text-slate-600">Internet</span>
                    <select value={sel[p].internetId ?? ""} onChange={(e) => update(p, { internetId: e.target.value || null })} className="w-full rounded-md border px-2 py-1.5">
                      <option value="">None</option>
                      {internet.map((i) => <option key={i.id} value={i.id}>{i.name} - {formatCents(i.monthlyCents)}</option>)}
                    </select>
                  </label>
                )}
                {mobile.length > 0 && (
                  <div>
                    <span className="mb-1 block text-xs font-semibold text-slate-600">Mobile lines</span>
                    {mobile.map((m) => {
                      const qty = sel[p].mobileLines?.find((l) => l.planId === m.id)?.qty ?? 0;
                      return (
                        <div key={m.id} className="mb-1 flex items-center justify-between gap-2">
                          <span>{m.name} - {formatCents(m.monthlyCents)}</span>
                          <input type="number" min={0} max={50} value={qty} aria-label={`${m.name} lines`} className="w-16 rounded-md border px-2 py-1"
                            onChange={(e) => {
                              const n = Math.max(0, Math.min(50, Number(e.target.value) || 0));
                              const rest = (sel[p].mobileLines ?? []).filter((l) => l.planId !== m.id);
                              update(p, { mobileLines: n ? [...rest, { planId: m.id, qty: n }] : rest });
                            }} />
                        </div>
                      );
                    })}
                  </div>
                )}
                {landline.length > 0 && (
                  <label className="flex items-center justify-between gap-2">
                    <span>Landline - {formatCents(landline[0].monthlyCents)}</span>
                    <input type="number" min={0} max={50} value={sel[p].landlineQty ?? 0} aria-label="Landline lines" className="w-16 rounded-md border px-2 py-1"
                      onChange={(e) => update(p, { landlineQty: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })} />
                  </label>
                )}

                {quote && (
                  <div className="border-t pt-3">
                    {quote.lines.map((l) => (
                      <div key={l.itemId} className="flex justify-between"><span>{l.label} × {l.qty}</span><span className="tabular-nums">{formatCents(l.totalCents)}</span></div>
                    ))}
                    {quote.discounts.map((d) => (
                      <div key={d.label} className="flex justify-between text-green-700"><span>{d.label}</span><span className="tabular-nums">-{formatCents(Math.abs(d.cents))}</span></div>
                    ))}
                    {quote.lines.length > 0 && (
                      <>
                        <div className="flex justify-between text-slate-600"><span>Tax</span><span className="tabular-nums">{formatCents(quote.taxCents)}</span></div>
                        <div className="mt-1 flex justify-between text-base font-bold"><span>Monthly total</span><span className="tabular-nums">{formatCents(quote.monthlyTotalCents)}</span></div>
                        {quote.monthlySavingsCents != null && (
                          <div className="text-xs text-slate-600">{quote.monthlySavingsCents >= 0 ? "Saves" : "Costs"} {formatCents(Math.abs(quote.monthlySavingsCents))}/mo vs current bill</div>
                        )}
                      </>
                    )}
                    {quote.credits.map((c) => (
                      <div key={c.label} className="text-xs text-slate-600">{c.applied ? "Credit" : "Credit not applied"}: {c.label} {formatCents(c.cents)}{c.reason ? ` (${c.reason})` : ""}</div>
                    ))}
                    {[...quote.errors, ...quote.warnings].map((w) => <p key={w} className="mt-1 text-xs text-amber-800">{w}</p>)}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {result.cheaper && result.cheaper !== "tie" && <p className="text-sm font-medium">Lower monthly total: {TELECOM_PROVIDERS[result.cheaper].name}</p>}
      {result.notice && <p className="text-xs font-medium text-amber-800">{result.notice}</p>}
      {!result.issuable && <p className="text-xs text-amber-800">Preview only - this quote cannot be issued to a customer yet.</p>}
      <p className="text-xs text-slate-500">{result.disclaimer}</p>
    </div>
  );
}
