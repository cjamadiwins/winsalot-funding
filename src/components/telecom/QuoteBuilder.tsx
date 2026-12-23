"use client";

import { useState } from "react";
import ProviderLogo from "./ProviderLogo";
import PromotionBanner, { LandlineCreditBanner } from "./PromotionBanner";
import ServiceAvailabilityChecker, { ServiceAvailabilityButton, TelusAvailabilityButtons, TelusFibreAvailabilityButton } from "./ServiceAvailabilityChecker";
import { formatCents, isProvinceOnStandby, itemsFor, MOCK_CATALOGUE, providerAvailableIn, quotableProvinces, quotableProvincesFor, rogersWestId, ROGERS_WEST_PROVINCES, TELUS_MOBILITY_DEVICE_MAX_LINES, TELUS_MOBILITY_IDS, TELUS_MOBILITY_MAX_LINES, TELUS_MOBILITY_PLAN_LABELS, XFINITY_PROVINCES, type AddressType, type TelusMobilityPlanType, type CatalogueItem, type ProviderKey, type ProvinceCode } from "@/lib/telecom/catalogue";
import { QUOTE_PROVINCE_CODES, buildQuote, pruneSelectionsForProvince, type ProviderQuote, type ProviderSelection, type QuoteMode, type TelusMobilitySelection } from "@/lib/telecom/quote-engine";
import { ROGERS_XFINITY_CROSS_SELL_NOTE, ROGERS_XFINITY_NOTICE, TELECOM_INTERNET_BENEFITS, TELECOM_PROVIDERS, TELUS_GREEN, TELUS_MOBILITY_BYOD_NOTE, TELUS_MOBILITY_NOTICE, TELUS_RESIDENTIAL_NOTICE } from "@/lib/telecom/config";
import { saveQuoteAction } from "@/app/telecom/actions";
import { ALTERNATIVES_NOTE, BILL_CREDIT_NOT_DEDUCTED_NOTE, ROGERS_BUNDLE_NOTICE } from "@/lib/telecom/quote-document";
import { applicablePromotions, oneTimeBillCreditText, oneTimeCreditText, type Promotion } from "@/lib/telecom/promotions";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, canEmailQuote, type QuoteCustomer } from "@/lib/telecom/quote-document";

const TODAY = new Date().toISOString().slice(0, 10);
// Generally open provinces plus any standby province TELUS Business Mobility is exempt for (Quebec).
// Quebec stays unavailable for every other service (see provinceOpen below).
const PROVINCES: ProvinceCode[] = QUOTE_PROVINCE_CODES.filter((p) => quotableProvinces(MOCK_CATALOGUE).includes(p) || quotableProvincesFor(MOCK_CATALOGUE, "telusmobility").includes(p));

export type QuoteLeadPrefill = { id: string; province: ProvinceCode | null; customer: QuoteCustomer };
// A saved quotation being revised: its inputs are loaded and saving creates a NEW quotation.
export type QuoteRevisePrefill = { id: string; ref: string; province: ProvinceCode; mode: QuoteMode; selections: Partial<Record<ProviderKey, ProviderSelection>>; customer: QuoteCustomer; leadId: string | null; currentMonthlyBillCents: number | null; addressType?: AddressType; xfinityCrossSell?: boolean; xfinityCrossSellConfirmed?: boolean };

const PROVINCE_NAMES: Record<ProvinceCode, string> = {
  ON: "Ontario", AB: "Alberta", BC: "British Columbia", SK: "Saskatchewan", MB: "Manitoba", QC: "Quebec", NB: "New Brunswick", NL: "Newfoundland and Labrador",
  NS: "Nova Scotia", PE: "Prince Edward Island", YT: "Yukon", NT: "Northwest Territories", NU: "Nunavut",
};
const emptySel = (): ProviderSelection => ({ internetIds: [], mobileLines: [], landlineQty: 0, layout: "separate" });
// TELUS Business Mobility starts as BYOD with one line, so a quotation is shown straight away.
const emptyTelusMobilitySel = (): ProviderSelection => ({ ...emptySel(), telusMobility: { plan: "byod", lines: 1, devices: [] } });
const fromSaved = (v?: ProviderSelection): ProviderSelection => ({
  ...(v?.telusMobility ? { telusMobility: v.telusMobility } : {}),
  internetIds: [...new Set([...(v?.internetIds ?? []), ...(v?.internetId ? [v.internetId] : [])])],
  mobileLines: v?.mobileLines ?? [], landlineQty: v?.landlineQty ?? 0, layout: v?.layout ?? "combined",
});
const money = (cents: number | null) => (cents == null ? "" : String(cents / 100));

export default function QuoteBuilder({ initialMode = "compare", initialAddressType = "commercial", promotions = [], lead = null, revise = null }: { initialMode?: QuoteMode; initialAddressType?: AddressType; promotions?: Promotion[]; lead?: QuoteLeadPrefill | null; revise?: QuoteRevisePrefill | null }) {
  const [province, setProvince] = useState<ProvinceCode>(revise ? revise.province : lead?.province && PROVINCES.includes(lead.province) ? lead.province : "ON");
  const [showPreview, setShowPreview] = useState(false);
  // Service address type. Rogers Xfinity Residential is quoted only at a residential address (AB and BC).
  const [addressType, setAddressType] = useState<AddressType>(revise?.addressType ?? (initialAddressType === "residential" && (revise?.province ?? lead?.province ?? "") && XFINITY_PROVINCES.includes((revise?.province ?? lead?.province) as ProvinceCode) ? "residential" : "commercial"));
  const residential = addressType === "residential";
  const [xCross, setXCross] = useState<boolean>(revise?.xfinityCrossSell ?? false);
  const [xCrossConfirmed, setXCrossConfirmed] = useState<boolean>(revise?.xfinityCrossSellConfirmed ?? false);
  // Fields sent with every quote request (server recomputes everything from these).
  const addressFields = residential ? { addressType: "residential" as const, xfinityCrossSell: xCross, xfinityCrossSellConfirmed: xCross && xCrossConfirmed } : {};
  const [chosenMode, setMode] = useState<QuoteMode>(revise?.mode ?? initialMode);
  // Rogers plans appear only where pricing and availability are confirmed (Ontario, Alberta and British Columbia).
  // A province on admin standby (Quebec) stays closed to every service except TELUS Business Mobility.
  const provinceOpen = !isProvinceOnStandby(MOCK_CATALOGUE, province);
  const rogersAvailable = provinceOpen && providerAvailableIn(MOCK_CATALOGUE, "rogers", province, TODAY);
  // TELUS (Alberta and British Columbia) is an alternative where Bell or Rogers is unavailable.
  const telusAvailable = provinceOpen && providerAvailableIn(MOCK_CATALOGUE, "telus", province, TODAY);
  const bellAvailable = provinceOpen && providerAvailableIn(MOCK_CATALOGUE, "bell", province, TODAY);
  // TELUS Business Mobility: nationwide, every province and territory.
  const mobilityAvailable = providerAvailableIn(MOCK_CATALOGUE, "telusmobility", province, TODAY);
  // Resolve the quote type against what is quotable in the province (e.g. Saskatchewan and
  // Manitoba are Rogers only): fall back to the first provider that has plans there.
  const firstAvailable: QuoteMode = bellAvailable ? "bell" : rogersAvailable ? "rogers" : telusAvailable ? "telus" : mobilityAvailable ? "telusmobility" : "bell";
  const mode: QuoteMode = residential ? "rogers" :
    chosenMode === "compare" ? (bellAvailable && rogersAvailable ? "compare" : firstAvailable)
    : chosenMode === "telus" ? (telusAvailable ? "telus" : firstAvailable)
    : chosenMode === "telusmobility" ? (mobilityAvailable ? "telusmobility" : firstAvailable)
    : chosenMode === "rogers" ? (rogersAvailable ? "rogers" : firstAvailable)
    : bellAvailable ? "bell" : firstAvailable;
  // Rogers Western Canada: agents choose the contract length and Internet Only / Bundled pricing.
  const rogersWest = ROGERS_WEST_PROVINCES.includes(province) && !residential;
  const westFromSaved = (() => {
    const id = revise?.selections.rogers?.internetIds?.[0] ?? revise?.selections.rogers?.internetId ?? "";
    const m = /^rogers-w-\d+-(3|5)y-(bundle|solo)$/.exec(id);
    return m ? { years: Number(m[1]) as 3 | 5, bundled: m[2] === "bundle" } : null;
  })();
  const [westYears, setWestYears] = useState<3 | 5>(westFromSaved?.years ?? 3);
  const [westBundled, setWestBundled] = useState<boolean>(westFromSaved?.bundled ?? false);
  // Agent/admin confirmation required before a TELUS quotation can be emailed.
  const [telusConfirmed, setTelusConfirmed] = useState(false);
  const [sel, setSel] = useState<Record<ProviderKey, ProviderSelection>>({
    bell: revise ? fromSaved(revise.selections.bell) : emptySel(),
    rogers: revise ? fromSaved(revise.selections.rogers) : emptySel(),
    telus: revise ? fromSaved(revise.selections.telus) : emptySel(),
    telusmobility: revise?.selections.telusmobility?.telusMobility ? fromSaved(revise.selections.telusmobility) : emptyTelusMobilitySel(),
  });
  const [bill, setBill] = useState(revise ? money(revise.currentMonthlyBillCents) : "");
  const [customer, setCustomer] = useState<QuoteCustomer>(revise?.customer ?? lead?.customer ?? { businessName: "", contactName: "", email: "", phone: "", serviceAddress: "", city: "" });
  const [busy, setBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(emailToCustomer: boolean) {
    if (emailToCustomer && !window.confirm("Email this quotation (with PDF) to the customer now?")) return;
    setBusy(true);
    setSaveMsg(null);
    try {
      const billCents = bill.trim() === "" ? null : Math.round(parseFloat(bill) * 100);
      const res = await saveQuoteAction({ province, mode, selections: sel, customer, leadId: lead?.id ?? revise?.leadId ?? null, reviseOf: revise?.id ?? null, telusBusinessConfirmed: telusConfirmed, currentMonthlyBillCents: Number.isFinite(billCents) ? billCents : null, ...addressFields }, emailToCustomer);
      setSaveMsg(res.ok ? { ok: true, text: res.emailed ? `Quotation ${res.ref} emailed to the customer.` : `Quotation ${res.ref} saved.` } : { ok: false, text: res.error });
    } catch {
      setSaveMsg({ ok: false, text: "The quotation could not be saved." });
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    setBusy(true);
    setPdfError(null);
    try {
      const billCents = bill.trim() === "" ? null : Math.round(parseFloat(bill) * 100);
      const res = await fetch("/telecom/quotes/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ province, mode, selections: sel, customer, telusBusinessConfirmed: telusConfirmed, currentMonthlyBillCents: Number.isFinite(billCents) ? billCents : null, ...addressFields }),
      });
      if (!res.ok) throw new Error("The PDF could not be created.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = "winsalot-quotation.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setPdfError(e instanceof Error ? e.message : "The PDF could not be created.");
    } finally {
      setBusy(false);
    }
  }

  const providers: ProviderKey[] = mode === "compare" ? ["bell", "rogers"] : [mode];
  // Switching contract length / pricing type keeps the same speeds, re-pointed at the new price list.
  const remapWest = (years: 3 | 5, bundled: boolean) => {
    setWestYears(years);
    setWestBundled(bundled);
    setSel((s) => ({
      ...s,
      rogers: {
        ...s.rogers,
        internetIds: (s.rogers.internetIds ?? []).map((id) => {
          const m = /^rogers-w-(\d+)-/.exec(id);
          return m ? rogersWestId(Number(m[1]), years, bundled) : id;
        }),
      },
    }));
  };
  const update = (p: ProviderKey, patch: Partial<ProviderSelection>) => setSel((s) => ({ ...s, [p]: { ...s[p], ...patch } }));
  // One click: every available internet package, every mobility plan (1 line each unless already set) and the landline (1 unless set).
  const selectAll = (p: ProviderKey, internetIds: string[], mobileIds: string[], hasLandline: boolean) =>
    setSel((s) => ({
      ...s,
      [p]: {
        ...s[p], internetIds,
        mobileLines: mobileIds.map((id) => ({ planId: id, qty: s[p].mobileLines?.find((l) => l.planId === id)?.qty || 1 })),
        landlineQty: hasLandline ? s[p].landlineQty || 1 : 0,
      },
    }));

  const result = (() => {
    const billCents = bill.trim() === "" ? null : Math.round(parseFloat(bill) * 100);
    return buildQuote(
      { province, mode, selections: sel, currentMonthlyBillCents: Number.isFinite(billCents) ? billCents : null, asOf: TODAY, ...addressFields },
      MOCK_CATALOGUE,
    );
  })();

  // On-screen preview: the SAME pure builders the server uses for the PDF and the
  // email, so what the agent reads here is what the customer receives. The
  // server recomputes everything again when saving or sending.
  const preview = (() => {
    if (!showPreview) return null;
    const billCents = bill.trim() === "" ? null : Math.round(parseFloat(bill) * 100);
    const doc = buildQuoteDocument({
      ref: "PREVIEW", issuedOn: TODAY, validityDays: null, customer,
      input: { province, mode, selections: sel, currentMonthlyBillCents: Number.isFinite(billCents) ? billCents : null, asOf: TODAY, ...addressFields },
      catalogue: MOCK_CATALOGUE, promotions, telusBusinessConfirmed: telusConfirmed,
    });
    const gate = canEmailQuote(doc);
    const text = buildQuoteEmailText(doc, "Your Winsalot agent", { unsubscribeUrl: `${window.location.origin}/unsubscribe/<added-when-sent>` });
    const html = buildQuoteEmailHtml(doc, "Your Winsalot agent", { siteUrl: window.location.origin });
    return { doc, gate, text, html };
  })();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-4 rounded-xl border bg-white p-4">
        <label className="text-sm">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Province</span>
          <select value={province} onChange={(e) => { const next = e.target.value as ProvinceCode; const nextType: AddressType = residential && XFINITY_PROVINCES.includes(next) ? "residential" : "commercial"; if (nextType !== addressType) { setAddressType(nextType); setSel((cur) => ({ ...cur, rogers: emptySel() })); } setProvince(next); setSel((cur) => ({ bell: cur.bell, rogers: cur.rogers, telus: cur.telus, telusmobility: cur.telusmobility, ...pruneSelectionsForProvince(cur, MOCK_CATALOGUE, next, TODAY, nextType) } as Record<ProviderKey, ProviderSelection>)); }} className="rounded-md border px-2 py-1.5">
            {PROVINCES.map((p) => <option key={p} value={p}>{p} - {PROVINCE_NAMES[p]}</option>)}
          </select>
        </label>
        <div className="text-sm" data-address-type>
          <span className="mb-1 block text-xs font-semibold text-slate-600">Service address type</span>
          <div className="inline-flex overflow-hidden rounded-md border" role="group" aria-label="Service address type">
            {(["commercial", "residential"] as const).map((t) => {
              const off = t === "residential" && !XFINITY_PROVINCES.includes(province);
              return (
                <button key={t} type="button" disabled={off} aria-pressed={addressType === t} title={off ? "Rogers Xfinity Residential is offered in Alberta and British Columbia only" : undefined}
                  onClick={() => { if (t !== addressType) { setAddressType(t); setSel((cur) => ({ ...cur, rogers: emptySel() })); setXCross(false); setXCrossConfirmed(false); } }}
                  className={`px-3 py-1.5 text-sm disabled:opacity-40 ${addressType === t ? "bg-slate-900 text-white" : "bg-white"}`}>
                  {t === "commercial" ? "Commercial" : "Residential"}
                </button>
              );
            })}
          </div>
        </div>
        <div className="text-sm">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Quote for</span>
          <div className="inline-flex overflow-hidden rounded-md border">
            {(["bell", "rogers", "telus", "telusmobility", "compare"] as const).map((m) => {
              const off = residential ? m !== "rogers" : m === "telusmobility" ? !mobilityAvailable : m === "telus" ? !telusAvailable : m === "bell" ? !bellAvailable : m === "rogers" ? !rogersAvailable : !(bellAvailable && rogersAvailable);
              return (
                <button key={m} type="button" disabled={off} title={off ? (m === "telus" ? "TELUS is offered in Alberta and British Columbia only" : m === "bell" ? `No Bell plans in ${province}` : `No confirmed ${m === "compare" ? "Bell and Rogers" : "Rogers"} plans in ${province} yet`) : undefined} onClick={() => setMode(m)} className={`px-3 py-1.5 text-sm disabled:opacity-40 ${mode === m ? "bg-slate-900 text-white" : "bg-white"}`}>
                  {m === "compare" ? "Side by side" : m === "bell" ? "Bell only" : m === "telus" ? "TELUS Internet" : m === "telusmobility" ? "TELUS Mobility" : "Rogers only"}
                </button>
              );
            })}
          </div>
        </div>
        <label className="text-sm">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Current monthly bill (CAD, tax incl.)</span>
          <input value={bill} onChange={(e) => setBill(e.target.value)} inputMode="decimal" placeholder="optional" className="w-40 rounded-md border px-2 py-1.5" />
        </label>
      </div>

      <div className={`grid gap-x-5 gap-y-5 ${providers.length === 2 ? "lg:grid-cols-2 lg:grid-rows-[repeat(5,auto)] lg:gap-y-0" : ""}`}>
        {providers.map((p) => {
          const tmP = p === "telusmobility";
          const westP = p === "rogers" && rogersWest;
          const xfinityP = p === "rogers" && residential;
          const internet = itemsFor(MOCK_CATALOGUE, p, "internet", province, TODAY, addressType).filter((i) => !westP || (i.termMonths === westYears * 12 && (i.pricingType === "bundled") === westBundled));
          const mobile = itemsFor(MOCK_CATALOGUE, p, "mobility", province, TODAY, addressType);
          const landline = itemsFor(MOCK_CATALOGUE, p, "landline", province, TODAY, addressType);
          const providerQuotes = result.quotes.filter((q) => q.provider === p);
          const accent = TELECOM_PROVIDERS[p].accent;
          return (
            // Five fixed rows (heading, controls, packages, credit banner, quotation preview).
            // In side-by-side mode each provider card is a subgrid over the same five rows,
            // so headings, controls, banners and previews start at identical positions.
            <section key={p} className={`rounded-xl border bg-white text-sm ${providers.length === 2 ? "max-lg:mb-0 lg:row-span-5 lg:grid lg:grid-rows-subgrid" : ""}`} style={{ borderColor: accent }} data-provider-card={p}>
              <div className="px-4 py-3" style={{ backgroundColor: TELECOM_PROVIDERS[p].accentSoft }}>
                <ProviderLogo provider={p} showName xfinity={xfinityP} />
              </div>
              <div className="space-y-3 px-4 pt-4">
                {tmP && <TelusMobilityPlanControls value={sel.telusmobility.telusMobility ?? { plan: "byod", lines: 1, devices: [] }} onChange={(v) => update("telusmobility", { telusMobility: v })} />}
                {!tmP && <><div className="flex flex-wrap items-center justify-between gap-2">
                  <button type="button" onClick={() => selectAll(p, internet.map((i) => i.id), mobile.map((m) => m.id), landline.length > 0)} className="rounded-md border border-slate-900 px-2 py-1 text-xs font-medium">
                    Select all available packages
                  </button>
                  <button type="button" onClick={() => update(p, { internetIds: [], mobileLines: [], landlineQty: 0 })} className="rounded-md border px-2 py-1 text-xs">Clear</button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs" role="group" aria-label={`${TELECOM_PROVIDERS[p].name} layout`}>
                  {(["separate", "combined"] as const).map((l) => (
                    <button key={l} type="button" onClick={() => update(p, { layout: l })} className={`rounded-md border px-2 py-1 ${sel[p].layout === l ? "bg-slate-900 text-white" : "bg-white"}`}>
                      {l === "separate" ? "Separate options" : "One combined quotation"}
                    </button>
                  ))}
                  <span className="text-slate-500">{sel[p].layout === "separate" ? "Each package is its own option." : "Mobility/landline lines are added to each internet package."}</span>
                </div></>}
              </div>
              <div className="space-y-3 px-4 pt-3">
                {tmP && <TelusMobilityDevices value={sel.telusmobility.telusMobility ?? { plan: "byod", lines: 1, devices: [] }} onChange={(v) => update("telusmobility", { telusMobility: v })} />}
                {!tmP && xfinityP && (
                  <div className="space-y-2 rounded-md bg-slate-50 p-2 text-xs" data-xfinity-options>
                    <div role="group" aria-label="Cross-sell pricing" className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-600">Pricing</span>
                      {([false, true] as const).map((c) => (
                        <button key={String(c)} type="button" aria-pressed={xCross === c} onClick={() => { setXCross(c); if (!c) setXCrossConfirmed(false); }} className={`rounded-md border px-2 py-1 ${xCross === c ? "bg-slate-900 text-white" : "bg-white"}`}>{c ? "Cross-sell" : "Without cross-sell"}</button>
                      ))}
                    </div>
                    {xCross && (
                      <label className="flex items-start gap-2 text-slate-700">
                        <input type="checkbox" checked={xCrossConfirmed} onChange={(e) => setXCrossConfirmed(e.target.checked)} className="mt-0.5" />
                        <span>I confirm cross-sell eligibility (the customer has an eligible existing Rogers service). The cross-sell discount is applied only when this is confirmed.</span>
                      </label>
                    )}
                    {xCross && !xCrossConfirmed && <p className="rounded border-l-4 border-amber-600 bg-amber-50 p-2 text-amber-900" data-xfinity-unconfirmed>Cross-sell eligibility is not confirmed, so the without cross-sell price is shown and this quotation cannot be emailed.</p>}
                    <p className="text-slate-600">A one-time shipping fee of {formatCents(2999)} (plus tax) is added separately. {ROGERS_XFINITY_NOTICE}</p>
                  </div>
                )}
                {!tmP && westP && (
                  <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-md bg-slate-50 p-2 text-xs" data-rogers-west-options>
                    <div role="group" aria-label="Contract length" className="flex items-center gap-2">
                      <span className="font-semibold text-slate-600">Contract</span>
                      {([3, 5] as const).map((y) => (
                        <button key={y} type="button" onClick={() => remapWest(y, westBundled)} aria-pressed={westYears === y} className={`rounded-md border px-2 py-1 ${westYears === y ? "bg-slate-900 text-white" : "bg-white"}`}>{y}-year</button>
                      ))}
                    </div>
                    <div role="group" aria-label="Pricing" className="flex items-center gap-2">
                      <span className="font-semibold text-slate-600">Pricing</span>
                      {([false, true] as const).map((b) => (
                        <button key={String(b)} type="button" onClick={() => remapWest(westYears, b)} aria-pressed={westBundled === b} className={`rounded-md border px-2 py-1 ${westBundled === b ? "bg-slate-900 text-white" : "bg-white"}`}>{b ? "Bundled" : "Internet only"}</button>
                      ))}
                    </div>
                    {westBundled && <p className="basis-full rounded border-l-4 border-amber-600 bg-amber-50 p-2 text-amber-900">{ROGERS_BUNDLE_NOTICE}</p>}
                  </div>
                )}
                {!tmP && internet.length > 0 && (
                  <fieldset>
                    <legend className="mb-1 text-xs font-semibold text-slate-600">Internet packages (alternatives)</legend>
                    {internet.map((i) => (
                      <label key={i.id} className="mb-0.5 flex items-center gap-2">
                        <input type="checkbox" checked={sel[p].internetIds?.includes(i.id) ?? false}
                          onChange={(e) => update(p, { internetIds: e.target.checked ? [...(sel[p].internetIds ?? []), i.id] : (sel[p].internetIds ?? []).filter((x) => x !== i.id) })} />
                        <span>{i.name} - {formatCents(i.monthlyCents)}{i.crossSellDiscountCents ? <span className="text-slate-500"> ({formatCents(i.monthlyCents - i.crossSellDiscountCents)} with cross-sell)</span> : null}{i.regularMonthlyCents ? <span className="text-slate-500"> (regular {formatCents(i.regularMonthlyCents)})</span> : null}{i.speedText ? <span className="block text-xs text-slate-500">{i.speedText}</span> : null}</span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {!tmP && mobile.length > 0 && (
                  <div>
                    <span className="mb-1 block text-xs font-semibold text-slate-600">Mobility lines (quantity per plan)</span>
                    {mobile.map((m) => {
                      const qty = sel[p].mobileLines?.find((l) => l.planId === m.id)?.qty ?? 0;
                      return (
                        <div key={m.id} className="mb-2 flex items-start justify-between gap-2">
                          <span>
                            {m.name} - {formatCents(m.monthlyCents)}/month before tax
                            <PlanFeatures item={m} />
                          </span>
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
                {!tmP && landline.length > 0 && (
                  <label className="flex items-start justify-between gap-2">
                    <span>
                      Landline - {formatCents(landline[0].monthlyCents)}/month before tax
                      <PlanFeatures item={landline[0]} />
                    </span>
                    <input type="number" min={0} max={50} value={sel[p].landlineQty ?? 0} aria-label="Landline lines" className="w-16 rounded-md border px-2 py-1"
                      onChange={(e) => update(p, { landlineQty: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })} />
                  </label>
                )}

              </div>
              <div className="px-4 pt-3">
                {p === "telus" ? (
                  <div className="mb-3 space-y-2" data-telus-panel>
                    <TelusAvailabilityButtons />
                    <p className="rounded border-l-4 bg-amber-50 p-2 text-xs text-amber-900" style={{ borderColor: TELUS_GREEN }}>{TELUS_RESIDENTIAL_NOTICE}</p>
                    <label className="flex items-start gap-2 text-xs text-slate-700">
                      <input type="checkbox" checked={telusConfirmed} onChange={(e) => setTelusConfirmed(e.target.checked)} className="mt-0.5" />
                      <span>I confirm TELUS has approved these plans for this business customer and that Winsalot Corp. is authorized to quote them. (Required before a TELUS quotation can be emailed.)</span>
                    </label>
                  </div>
                ) : p === "telusmobility" ? <ServiceAvailabilityChecker provider="telusmobility" /> : <div className="mb-3"><ServiceAvailabilityButton provider={p} /></div>}
                {p === "bell" && (province === "AB" || province === "BC") && <div className="mb-3"><TelusFibreAvailabilityButton /></div>}
                {!(p === "bell" && (province === "AB" || province === "BC")) && !xfinityP && <PromotionBanner provider={p} promotions={promotions} asOf={TODAY} />}
                {p === "bell" && landline.some((l) => l.signupCreditCents && l.creditConfirmed && !l.noCreditProvinces?.includes(province)) && <LandlineCreditBanner />}
              </div>
              <div className="space-y-3 px-4 pb-4">
                {providerQuotes.length > 1 && <p className="rounded bg-slate-100 p-2 text-xs font-medium">{ALTERNATIVES_NOTE}</p>}
                {providerQuotes.map((quote, idx) => <OptionCard key={idx} quote={quote} index={idx + 1} count={providerQuotes.length} promotions={promotions} province={province} />)}
              </div>
            </section>
          );
        })}
      </div>

      {result.truncated && <p className="text-xs font-medium text-amber-800">Too many options selected; only the first 40 are shown. Narrow the selection.</p>}
      {result.cheaper && result.cheaper !== "tie" && <p className="text-sm font-medium">Lower monthly total: {TELECOM_PROVIDERS[result.cheaper].name}</p>}
      <section className="rounded-xl border bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold text-slate-800">Customer details</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {([
            ["businessName", residential ? "Business name (optional)" : "Business name"], ["contactName", "Contact name"], ["email", "Email"],
            ["phone", "Phone"], ["serviceAddress", "Service address"], ["city", "City"],
          ] as const).map(([k, label]) => (
            <label key={k} className="text-sm">
              <span className="mb-1 block text-xs font-semibold text-slate-600">{label}</span>
              <input value={customer[k]} onChange={(e) => setCustomer((c) => ({ ...c, [k]: e.target.value }))} className="w-full rounded-md border px-2 py-1.5" />
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={downloadPdf} disabled={busy} className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
            {busy ? "Preparing PDF..." : result.issuable ? "Download PDF" : "Download preview PDF"}
          </button>
          <button type="button" onClick={() => save(false)} disabled={busy || !result.issuable} title={result.issuable ? undefined : "Only a complete, confirmed quotation can be saved"} className="rounded-md border px-3 py-1.5 text-sm font-medium disabled:opacity-50">
            Save quotation
          </button>
          <button type="button" onClick={() => setShowPreview((v) => !v)} className="rounded-md border border-slate-900 px-3 py-1.5 text-sm font-medium">
            {showPreview ? "Hide preview" : "Preview quote & email"}
          </button>
          <span className="text-xs text-slate-500">Emailed quotes are tracked (sent, delivered, opened) with follow-ups at 2, 5 and 10 days.</span>
        </div>
        {pdfError && <p className="mt-2 text-xs text-red-700">{pdfError}</p>}
        {saveMsg && <p className={`mt-2 text-xs ${saveMsg.ok ? "text-green-700" : "text-red-700"}`} role="status">{saveMsg.text}</p>}
      </section>
      {preview && (
        <section className="rounded-xl border bg-white p-4" aria-label="Quote and email preview">
          <h2 className="mb-1 text-sm font-semibold text-slate-800">Email preview</h2>
          <p className="mb-2 text-xs text-slate-600">To: {customer.email || "(no email yet)"} · Subject: {preview.text.subject} · PDF attached</p>
          <iframe title="Customer email preview" sandbox="" srcDoc={preview.html} className="h-[28rem] w-full rounded-md border" />
          {!preview.gate.ok && (
            <ul className="mt-2 list-disc pl-5 text-xs text-amber-800">{preview.gate.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => save(true)} disabled={busy || !preview.gate.ok} className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
              Save &amp; email to customer
            </button>
            <span className="text-xs text-slate-500">Customers who unsubscribed or are on the do-not-contact list are blocked automatically. An unsubscribe link is added when sent.</span>
          </div>
        </section>
      )}
      {result.notice && <p className="text-xs font-medium text-amber-800">{result.notice}</p>}
      {!result.issuable && <p className="text-xs text-amber-800">Preview only - this quote cannot be issued to a customer yet.</p>}
      <p className="text-xs text-slate-500">{result.disclaimer}</p>
    </div>
  );
}

function OptionCard({ quote, index, count, promotions, province }: { quote: ProviderQuote; index: number; count: number; promotions: Promotion[]; province: ProvinceCode }) {
  // Provider promotions (Rogers CA$600) use the same one-time credit box as the Bell credits.
  const xfinity = MOCK_CATALOGUE.items.find((i) => i.id === quote.internetId)?.line === "xfinity";
  const promoCredits = applicablePromotions(promotions, { provider: quote.provider, province, internetId: quote.internetId, asOf: TODAY, residential: xfinity }).map((pr) => oneTimeBillCreditText(pr.amountCents));
  return (
    <div className="border-t pt-3">
      {count > 1 && <div className="mb-1 text-xs font-bold">Option {index} of {count}{quote.optionLabel ? ` - ${quote.optionLabel}` : ""}</div>}
      {quote.lines.map((l) => (
        <div key={l.itemId} className="flex justify-between"><span>{l.label} × {l.qty}</span><span className="tabular-nums">{formatCents(l.totalCents)}</span></div>
      ))}
      {quote.discounts.map((d) => (
        <div key={d.label} className="flex justify-between text-green-700"><span>{d.label}</span><span className="tabular-nums">-{formatCents(Math.abs(d.cents))}</span></div>
      ))}
      {quote.lines.length > 0 && (
        <>
          <div className="flex justify-between border-t pt-1 text-slate-700"><span>Monthly price (before tax)</span><span className="tabular-nums">{formatCents(quote.subtotalCents)}</span></div>
          {quote.taxes.map((t) => (
            <div key={t.name} className="flex justify-between text-slate-600"><span>{t.name}</span><span className="tabular-nums">{formatCents(t.cents)}</span></div>
          ))}
          <div className="mt-1 flex justify-between text-base font-bold"><span>Monthly total (after tax)</span><span className="tabular-nums">{formatCents(quote.monthlyTotalCents)}</span></div>
          {quote.oneTimeLines.map((l) => <div key={l.label} className="flex justify-between text-slate-700"><span>{l.label}</span><span className="tabular-nums">{formatCents(l.cents)}</span></div>)}
          {quote.oneTimeTotalCents > 0 && <div className="flex justify-between text-slate-700"><span>One-time charges (incl. tax)</span><span className="tabular-nums">{formatCents(quote.oneTimeTotalCents)}</span></div>}
          {quote.monthlySavingsCents != null && (
            <div className="text-xs text-slate-600">{quote.monthlySavingsCents >= 0 ? "Saves" : "Costs"} {formatCents(Math.abs(quote.monthlySavingsCents))}/mo vs current bill</div>
          )}
        </>
      )}
      {quote.provider === "telusmobility" && quote.lines.length > 0 && (
        <p className="mt-2 rounded border-l-4 bg-slate-50 p-2 text-xs text-slate-700" style={{ borderColor: TELUS_GREEN }} data-telus-mobility-notice>{TELUS_MOBILITY_NOTICE}</p>
      )}
      {quote.provider === "telus" && quote.internetId && quote.lines.length > 0 && (() => {
        const item = MOCK_CATALOGUE.items.find((i) => i.id === quote.internetId);
        return item ? <div className="mt-2 rounded border-l-4 bg-slate-50 p-2 text-xs" style={{ borderColor: TELUS_GREEN }}><div className="font-semibold">{item.speedText}</div>{item.regularMonthlyCents ? <div>Regular price: <s>{formatCents(item.regularMonthlyCents)}</s> (before tax)</div> : null}<PlanFeatures item={item} /></div> : null;
      })()}
      {quote.provider !== "telus" && quote.provider !== "telusmobility" && !xfinity && quote.internetId && quote.lines.length > 0 && (
        <div className="mt-2 rounded border-l-2 bg-slate-50 p-2 text-xs">
          <div className="font-semibold">{TELECOM_INTERNET_BENEFITS.heading}</div>
          <div>{TELECOM_INTERNET_BENEFITS.modem} - <b className="text-green-700">FREE</b></div>
          <div>{TELECOM_INTERNET_BENEFITS.installLabel} - <s className="text-slate-500">{formatCents(TELECOM_INTERNET_BENEFITS.installWaivedCents[quote.provider as "bell" | "rogers"])}</s> <b className="text-green-700">FREE</b></div>
        </div>
      )}
      {quote.lines.some((l) => l.kind === "mobility" || l.kind === "landline") && (
        <div className="mt-2 space-y-1 text-xs">
          {quote.lines.filter((l) => l.kind !== "internet").map((l) => {
            const item = MOCK_CATALOGUE.items.find((i) => i.id === l.itemId);
            return item ? <div key={l.itemId}><div className="font-semibold">{l.label}</div><PlanFeatures item={item} /></div> : null;
          })}
        </div>
      )}
      {xfinity && <p className="mt-2 rounded border-l-4 bg-slate-50 p-2 text-xs text-slate-700" style={{ borderColor: TELECOM_PROVIDERS.rogers.accent }} data-xfinity-notice>{ROGERS_XFINITY_NOTICE} {ROGERS_XFINITY_CROSS_SELL_NOTE}</p>}
      {quote.internetId && MOCK_CATALOGUE.items.find((i) => i.id === quote.internetId)?.pricingType === "bundled" && (
        <p className="mt-2 rounded border-l-4 border-amber-600 bg-amber-50 p-2 text-xs text-amber-900" data-bundle-notice>{ROGERS_BUNDLE_NOTICE}</p>
      )}
      {promoCredits.map((t) => (
        <div key={t} className="mt-2 rounded-md border-2 border-emerald-600 bg-emerald-50 p-2 text-xs" data-bill-credit="internet">
          <div className="text-sm font-bold text-emerald-700">{t}</div>
          <div className="text-emerald-900">{BILL_CREDIT_NOT_DEDUCTED_NOTE}</div>
        </div>
      ))}
      {quote.credits.map((c) =>
        (c.kind === "landline" || c.kind === "internet") && c.applied ? (
          <div key={c.label} className="mt-2 rounded-md border-2 border-emerald-600 bg-emerald-50 p-2 text-xs" data-bill-credit={c.kind}>
            <div className="text-sm font-bold text-emerald-700">{oneTimeCreditText(c.cents)}</div>
            <div className="text-emerald-900">{BILL_CREDIT_NOT_DEDUCTED_NOTE}</div>
          </div>
        ) : (
          <div key={c.label} className="text-xs text-slate-600">{c.applied ? "Credit" : "Credit not applied"}: {c.label} {formatCents(c.cents)}{c.reason ? ` (${c.reason})` : ""}</div>
        ),
      )}
      {[...quote.errors, ...quote.warnings].map((w) => <p key={w} className="mt-1 text-xs text-amber-800">{w}</p>)}
    </div>
  );
}

// Feature lines for a mobility or landline plan. A highlighted feature (the
// Rogers $55 plan's unlimited calling to 27 countries) is called out in green.
function PlanFeatures({ item }: { item: CatalogueItem }) {
  if (!item.features?.length) return null;
  return (
    <ul className="mt-0.5 space-y-0.5 text-xs">
      {item.features.map((f) => (
        <li key={f.text} className={f.highlight ? "rounded border-l-4 border-emerald-600 bg-emerald-50 px-1.5 py-0.5 font-bold text-emerald-900" : "text-slate-600"}>
          {f.highlight ? "★ " : "• "}{f.text}
        </li>
      ))}
    </ul>
  );
}

// TELUS Business Mobility controls. Plan type (BYOD or Device Plan) and number of lines; the
// engine prices the first line and additional lines from the catalogue.
function TelusMobilityPlanControls({ value, onChange }: { value: TelusMobilitySelection; onChange: (v: TelusMobilitySelection) => void }) {
  const byod = value.plan === "byod";
  const maxLines = byod ? TELUS_MOBILITY_MAX_LINES : TELUS_MOBILITY_DEVICE_MAX_LINES;
  const price = (id: string) => formatCents(MOCK_CATALOGUE.items.find((i) => i.id === id)?.monthlyCents ?? 0);
  return (
    <div className="space-y-3 rounded-md bg-slate-50 p-2 text-xs" data-telus-mobility-controls>
      <div role="group" aria-label="TELUS Mobility plan type" className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-600">Plan</span>
        {(["byod", "device"] as TelusMobilityPlanType[]).map((t) => (
          <button key={t} type="button" aria-pressed={value.plan === t} onClick={() => onChange({ ...value, plan: t, lines: t === "device" ? Math.min(value.lines, TELUS_MOBILITY_DEVICE_MAX_LINES) : value.lines, devices: t === "byod" ? [] : trimDevices(value.devices ?? [], Math.min(value.lines, TELUS_MOBILITY_DEVICE_MAX_LINES)) })}
            className={`rounded-md border px-2 py-1 ${value.plan === t ? "bg-slate-900 text-white" : "bg-white"}`}>{TELUS_MOBILITY_PLAN_LABELS[t]}</button>
        ))}
      </div>
      <label className="flex items-center gap-2">
        <span className="font-semibold text-slate-600">Number of lines</span>
        <input type="number" min={1} max={maxLines} value={value.lines} aria-label="TELUS Mobility lines" className="w-20 rounded-md border px-2 py-1"
          onChange={(e) => { const n = Math.max(1, Math.min(maxLines, Math.floor(Number(e.target.value)) || 1)); onChange({ ...value, lines: n, devices: trimDevices(value.devices ?? [], n) }); }} />
      </label>
      <ul className="space-y-0.5 text-slate-700">
        {byod ? (
          <>
            <li>First line: {price(TELUS_MOBILITY_IDS.byodFirst)}/month - 160 GB Canada-USA</li>
            <li>Additional lines: {price(TELUS_MOBILITY_IDS.byodAdditional)}/month each - 120 GB Canada-wide</li>
          </>
        ) : (
          <>
            <li>First line: {price(TELUS_MOBILITY_IDS.deviceFirst)}/month - 160 GB Canada-USA</li>
            <li>Second line: {price(TELUS_MOBILITY_IDS.deviceAdditional)}/month - 120 GB Canada-wide</li>
          </>
        )}
      </ul>
      {byod ? <p className="text-slate-600">{TELUS_MOBILITY_BYOD_NOTE}</p> : <p className="text-slate-600">Device Plans are limited to {TELUS_MOBILITY_DEVICE_MAX_LINES} lines until pricing for 3 or more lines is confirmed.</p>}
    </div>
  );
}

// Device Plans: one device per line (iPhone 17 $15/month, Pixel 11 $0/month).
function TelusMobilityDevices({ value, onChange }: { value: TelusMobilitySelection; onChange: (v: TelusMobilitySelection) => void }) {
  if (value.plan !== "device") return null;
  const devices = MOCK_CATALOGUE.items.filter((i) => i.provider === "telusmobility" && i.kind === "device" && i.active);
  const qtyOf = (id: string) => value.devices?.find((d) => d.deviceId === id)?.qty ?? 0;
  const total = (value.devices ?? []).reduce((a, d) => a + d.qty, 0);
  return (
    <div data-telus-mobility-devices>
      <span className="mb-1 block text-xs font-semibold text-slate-600">Devices (one per line: {total} of {value.lines} selected)</span>
      {devices.map((d) => (
        <div key={d.id} className="mb-2 flex items-center justify-between gap-2">
          <span>{d.name} - {formatCents(d.monthlyCents)}/month before tax</span>
          <input type="number" min={0} max={value.lines} value={qtyOf(d.id)} aria-label={`${d.name} devices`} className="w-16 rounded-md border px-2 py-1"
            onChange={(e) => {
              const n = Math.max(0, Math.min(value.lines, Math.floor(Number(e.target.value)) || 0));
              const rest = (value.devices ?? []).filter((x) => x.deviceId !== d.id);
              onChange({ ...value, devices: n ? [...rest, { deviceId: d.id, qty: n }] : rest });
            }} />
        </div>
      ))}
      {total !== value.lines && <p className="text-xs text-amber-800">Select a device for each line to complete the quotation.</p>}
    </div>
  );
}

// Keeps the device total within the number of lines (extra devices are dropped from the end).
function trimDevices(devices: { deviceId: string; qty: number }[], lines: number): { deviceId: string; qty: number }[] {
  let left = lines;
  const out: { deviceId: string; qty: number }[] = [];
  for (const d of devices) {
    const q = Math.min(d.qty, left);
    if (q > 0) { out.push({ ...d, qty: q }); left -= q; }
  }
  return out;
}
