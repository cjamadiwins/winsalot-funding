import {
  displayRank,
  isOffered,
  itemsFor,
  providerAvailableIn,
  type AddressType,
  type Catalogue,
  type CatalogueItem,
  type ProviderKey,
  type ProvinceCode,
  type TelusMobilityPlanType,
  TELUS_MOBILITY_DEVICE_MAX_LINES,
  TELUS_MOBILITY_IDS,
  TELUS_MOBILITY_MAX_LINES,
  TELUS_MOBILITY_QUEBEC_NOTICE,
  TELUS_MOBILITY_STANDBY_EXEMPT,
  taxRateConfirmedFor,
  TELUS_MOBILITY_PLAN_LABELS,
} from "./catalogue";

// Pure quote calculator. No I/O, no clock, no randomness: the same inputs
// always give the same quote. All money is integer cents (CAD).
//
// Hard rules enforced here:
//  - Only items that serve the chosen province, are active and are not past
//    their promotion expiry can be quoted.
//  - Unconfirmed credits, terms, tax rates and eligibility lists are never
//    silently applied: credits are withheld, the rest is surfaced as a warning.
//  - Every quote is "subject to service availability, eligibility and final
//    provider approval" (QUOTE_DISCLAIMER).

export const QUOTE_DISCLAIMER =
  "All quotations are subject to service availability, eligibility and final provider approval. Pricing, terms and promotions may change without notice.";

export type QuoteMode = "bell" | "rogers" | "telus" | "telusmobility" | "compare";

export const QUOTE_PROVINCE_CODES: ProvinceCode[] = ["ON", "AB", "BC", "SK", "MB", "QC", "NB", "NL", "NS", "PE", "YT", "NT", "NU"];

export type QuoteLayout = "separate" | "combined";

// Hard cap on options per quotation so a "select all" can never produce an
// unreadable document or an oversized stored record.
export const MAX_QUOTE_OPTIONS = 40;

export type ProviderSelection = {
  // Legacy single internet package; merged into internetIds.
  internetId?: string | null;
  // Several internet packages. They are ALTERNATIVES: each one is quoted as
  // its own option and their monthly prices are never added together.
  internetIds?: string[];
  // "separate" (default for multi-package quotes in the builder): every
  // selected package/plan is its own option. "combined": add-ons (mobility,
  // landline) are added to each selected internet package. Default "combined"
  // keeps the earlier single-bundle behaviour.
  layout?: QuoteLayout;
  mobileLines?: { planId: string; qty: number }[];
  landlineQty?: number;
  // TELUS Business Mobility only: BYOD or Device Plan, number of lines, and (Device Plan)
  // one device per line. The per-line plan prices come from the catalogue.
  telusMobility?: TelusMobilitySelection;
};

export type TelusMobilitySelection = {
  plan: TelusMobilityPlanType;
  lines: number;
  devices?: { deviceId: string; qty: number }[];
};

// When the province changes, drops every selected package that is not offered in
// the new province (e.g. an Ontario-only Bell speed after switching to Alberta),
// so the province always controls what can be quoted. Never adds anything.
export function pruneSelectionsForProvince(
  sel: Partial<Record<ProviderKey, ProviderSelection>>, cat: Catalogue, province: ProvinceCode, asOf: string, addressType: AddressType = "commercial",
): Partial<Record<ProviderKey, ProviderSelection>> {
  const out: Partial<Record<ProviderKey, ProviderSelection>> = {};
  for (const provider of ["bell", "rogers", "telus", "telusmobility"] as ProviderKey[]) {
    const s = sel[provider];
    if (!s) continue;
    const ok = (kind: "internet" | "mobility" | "landline" | "device") => new Set(itemsFor(cat, provider, kind, province, asOf, addressType).map((i) => i.id));
    const internet = ok("internet");
    const mobility = ok("mobility");
    const devices = ok("device");
    out[provider] = {
      ...s,
      ...(s.telusMobility ? { telusMobility: mobility.size ? { ...s.telusMobility, devices: (s.telusMobility.devices ?? []).filter((d) => devices.has(d.deviceId)) } : undefined } : {}),
      ...(s.internetId !== undefined ? { internetId: s.internetId && internet.has(s.internetId) ? s.internetId : null } : {}),
      ...(s.internetIds ? { internetIds: s.internetIds.filter((id) => internet.has(id)) } : {}),
      ...(s.mobileLines ? { mobileLines: s.mobileLines.filter((l) => mobility.has(l.planId)) } : {}),
      ...(s.landlineQty !== undefined ? { landlineQty: ok("landline").size ? s.landlineQty : 0 } : {}),
    };
  }
  return out;
}

export type QuoteInput = {
  province: ProvinceCode;
  mode: QuoteMode;
  selections: Partial<Record<ProviderKey, ProviderSelection>>;
  // What the customer pays today, as printed on their bill (tax included).
  currentMonthlyBillCents?: number | null;
  // yyyy-mm-dd; passed in so the engine stays pure.
  asOf: string;
  // Service address type (default "commercial"). "residential" quotes only Rogers
  // Xfinity Residential plans (Alberta and British Columbia).
  addressType?: AddressType;
  // Xfinity only: the agent chose cross-sell pricing, and whether cross-sell
  // eligibility has been confirmed. The discount is applied ONLY when both are true.
  xfinityCrossSell?: boolean;
  xfinityCrossSellConfirmed?: boolean;
};

export type QuoteLine = {
  itemId: string;
  label: string;
  kind: CatalogueItem["kind"];
  qty: number;
  unitCents: number;
  totalCents: number;
};

export type QuoteCredit = { label: string; cents: number; month: number | null; applied: boolean; reason?: string; itemId?: string; kind?: CatalogueItem["kind"] };

export type ProviderQuote = {
  provider: ProviderKey;
  // Short name of this option, e.g. "Internet 1.5 Gbps + Landline x2".
  optionLabel: string;
  // The internet package in this option (null for mobility/landline-only).
  internetId: string | null;
  lines: QuoteLine[];
  // One-time charges (installation etc.) - only what the catalogue states.
  oneTimeLines: { label: string; qty: number; cents: number }[];
  oneTimeTaxes: { name: string; cents: number }[];
  oneTimeTotalCents: number; // tax included; 0 when the catalogue has none
  discounts: { label: string; cents: number }[];
  subtotalCents: number; // after discounts, before tax
  taxes: { name: string; cents: number }[];
  taxCents: number;
  monthlyTotalCents: number; // tax included
  credits: QuoteCredit[];
  appliedCreditsCents: number;
  // Positive = customer saves per month vs their current bill.
  monthlySavingsCents: number | null;
  termMonths: number | null;
  warnings: string[];
  errors: string[];
};

export type QuoteResult = {
  province: ProvinceCode;
  quotes: ProviderQuote[];
  // compare mode: the provider with the lower monthly total, if both valid.
  cheaper: ProviderKey | "tie" | null;
  disclaimer: string;
  // false until the province is open AND its tax rates and the price tax
  // treatment are admin-confirmed, and every quote is error-free. A quote that
  // is not issuable may be previewed but must not be sent to a customer.
  issuable: boolean;
  notice?: string;
  // Present when a selection was larger than MAX_QUOTE_OPTIONS.
  truncated?: boolean;
};

function pct(cents: number, rateBps: number): number {
  return Math.round((cents * rateBps) / 10000);
}

function quoteProvider(provider: ProviderKey, input: QuoteInput, cat: Catalogue, sel: ProviderSelection): ProviderQuote {
  const q: ProviderQuote = {
    provider, optionLabel: "", internetId: null, lines: [], oneTimeLines: [], oneTimeTaxes: [], oneTimeTotalCents: 0, discounts: [], subtotalCents: 0, taxes: [], taxCents: 0, monthlyTotalCents: 0,
    credits: [], appliedCreditsCents: 0, monthlySavingsCents: null, termMonths: null, warnings: [], errors: [],
  };
  const byId = new Map(cat.items.map((i) => [i.id, i]));

  // TELUS Business Mobility: first line + additional lines at the plan's own prices, then
  // (Device Plan only) one monthly device charge per line. Plans and devices come from the
  // catalogue; nothing here reads a Bell or Rogers rule, credit, promotion or term.
  function addTelusMobility(tm: TelusMobilitySelection | undefined) {
    if (!tm) return;
    if (tm.plan !== "byod" && tm.plan !== "device") { q.errors.push("Choose BYOD or a Device Plan."); return; }
    const n = tm.lines;
    if (!Number.isInteger(n) || n < 1 || n > TELUS_MOBILITY_MAX_LINES) { q.errors.push(`Number of lines must be a whole number from 1 to ${TELUS_MOBILITY_MAX_LINES}.`); return; }
    if (tm.plan === "device" && n > TELUS_MOBILITY_DEVICE_MAX_LINES) { q.errors.push(`Device Plans are limited to ${TELUS_MOBILITY_DEVICE_MAX_LINES} lines until pricing for 3 or more lines is confirmed.`); return; }
    if (input.province === "QC") q.warnings.push(TELUS_MOBILITY_QUEBEC_NOTICE);
    const ids = tm.plan === "byod" ? [TELUS_MOBILITY_IDS.byodFirst, TELUS_MOBILITY_IDS.byodAdditional] : [TELUS_MOBILITY_IDS.deviceFirst, TELUS_MOBILITY_IDS.deviceAdditional];
    const first = addLine(ids[0], 1);
    if (first) added.push({ item: first, qty: 1 });
    if (n > 1) { const more = addLine(ids[1], n - 1); if (more) added.push({ item: more, qty: n - 1 }); }
    const devices = new Map<string, number>();
    for (const d of tm.devices ?? []) if (d.qty > 0) devices.set(d.deviceId, (devices.get(d.deviceId) ?? 0) + d.qty);
    const deviceCount = [...devices.values()].reduce((a, b) => a + b, 0);
    if (tm.plan === "byod") {
      if (deviceCount > 0) q.errors.push("Devices are available with Device Plans only. Remove the devices or choose a Device Plan.");
      return;
    }
    if (deviceCount !== n) { q.errors.push(`Select one device for each line: ${n} line${n === 1 ? "" : "s"} need${n === 1 ? "s" : ""} ${n} device${n === 1 ? "" : "s"}, ${deviceCount} selected.`); return; }
    for (const [id, dq] of devices) {
      const item = byId.get(id);
      if (!item || item.kind !== "device") { q.errors.push(`Unknown device "${id}".`); continue; }
      const it = addLine(id, dq);
      if (it) added.push({ item: it, qty: dq });
    }
  }

  function addLine(id: string, qty: number) {
    const item = byId.get(id);
    if (!item || item.provider !== provider) { q.errors.push(`Unknown ${provider} item "${id}".`); return null; }
    if (!Number.isInteger(qty) || qty < 1) { q.errors.push(`${item.name}: quantity must be a whole number of at least 1.`); return null; }
    if (!item.active) { q.errors.push(`${item.name} is not currently offered.`); return null; }
    if (item.promoExpires && item.promoExpires < input.asOf) { q.errors.push(`${item.name}: promotion expired ${item.promoExpires}.`); return null; }
    if (!item.provinces.includes(input.province)) { q.errors.push(`${item.name} is not available in ${input.province}.`); return null; }
    if (!isOffered(item)) { q.errors.push(`${item.name} is not offered: its pricing and availability are not yet confirmed.`); return null; }
    const residential = input.addressType === "residential";
    if (item.line === "xfinity" && !residential) { q.errors.push(`${item.name} requires a residential service address.`); return null; }
    if (item.line !== "xfinity" && residential) { q.errors.push(`${item.name} is a business plan and is not offered at a residential service address.`); return null; }
    if (!item.provincesConfirmed) q.warnings.push(`${item.name}: provincial availability is not yet confirmed.`);
    q.lines.push({ itemId: item.id, label: item.name, kind: item.kind, qty, unitCents: item.monthlyCents, totalCents: item.monthlyCents * qty });
    if (item.installFeeCents != null && item.installFeeCents > 0) q.oneTimeLines.push({ label: `${item.name} - installation`, qty, cents: item.installFeeCents * qty });
    // Xfinity: a one-time shipping fee, shown separately (taxed with the one-time charges, never in the monthly price).
    if (item.shippingFeeCents) q.oneTimeLines.push({ label: "One-time shipping fee", qty: 1, cents: item.shippingFeeCents });
    return item;
  }

  const added: { item: CatalogueItem; qty: number }[] = [];
  if (provider === "telusmobility") addTelusMobility(sel.telusMobility);
  if (sel.internetId) { const it = addLine(sel.internetId, 1); if (it) { added.push({ item: it, qty: 1 }); q.internetId = it.id; } }
  for (const m of sel.mobileLines ?? []) { if (m.qty === 0) continue; const it = addLine(m.planId, m.qty); if (it) added.push({ item: it, qty: m.qty }); }
  if (sel.landlineQty && sel.landlineQty > 0) {
    const landline = cat.items.find((i) => i.provider === provider && i.kind === "landline" && i.active);
    if (!landline) q.errors.push(`${provider} landline is not offered.`);
    else { const it = addLine(landline.id, sel.landlineQty); if (it) added.push({ item: it, qty: sel.landlineQty }); }
  }
  if (q.lines.length === 0 && q.errors.length === 0) q.errors.push("Nothing selected.");

  // Bundle discounts (only confirmed rules).
  for (const rule of cat.bundleRules.filter((r) => r.provider === provider && (!r.provinces || r.provinces.includes(input.province)))) {
    if (!rule.confirmed) { q.warnings.push(`${rule.label}: not confirmed, not applied.`); continue; }
    const hasRequired = added.some((a) => a.item.kind === rule.requiresKind && (rule.eligiblePlanIds === null || rule.eligiblePlanIds.includes(a.item.id)));
    if (!hasRequired) continue;
    const targets = added.filter((a) => a.item.kind === rule.appliesToKind);
    for (const t of targets) {
      const cents = Math.min(rule.discountCents * t.qty, t.item.monthlyCents * t.qty);
      q.discounts.push({ label: rule.label, cents });
    }
    if (targets.length > 0 && rule.note) q.warnings.push(rule.note);
  }

  // Xfinity cross-sell: the discount is applied ONLY when cross-sell pricing was chosen AND
  // eligibility is confirmed. Otherwise the without-cross-sell price stands.
  for (const a of added) {
    if (!a.item.crossSellDiscountCents || !input.xfinityCrossSell) continue;
    if (input.xfinityCrossSellConfirmed) q.discounts.push({ label: "Rogers cross-sell discount", cents: a.item.crossSellDiscountCents * a.qty });
    else q.warnings.push("Cross-sell pricing is not applied: cross-sell eligibility is not confirmed.");
  }

  const gross = q.lines.reduce((s, l) => s + l.totalCents, 0);
  const disc = q.discounts.reduce((s, d) => s + d.cents, 0);
  q.subtotalCents = gross - disc;

  // Tax
  const rate = cat.taxRates.find((t) => t.province === input.province);
  if (!rate) q.errors.push(`No tax rate configured for ${input.province}.`);
  else {
    if (!taxRateConfirmedFor(rate, provider)) q.warnings.push(`${input.province} tax rates are not yet confirmed by an administrator.`);
    if (cat.settings.priceTaxTreatment === "inclusive") q.warnings.push("Prices are treated as tax-inclusive; no tax added.");
    else {
      for (const c of rate.components) q.taxes.push({ name: c.name, cents: pct(q.subtotalCents, c.rateBps) });
      q.taxCents = q.taxes.reduce((s, t) => s + t.cents, 0);
    }
  }
  for (const a of added) if (a.item.eligibility === "residential") q.warnings.push(`${a.item.name}: residential plan - business eligibility to be confirmed by TELUS.`);
  if (!cat.settings.priceTaxTreatmentConfirmed) q.warnings.push("Whether the supplied prices include tax is not confirmed; treated as before tax.");
  q.monthlyTotalCents = q.subtotalCents + q.taxCents;

  // One-time charges, taxed with the same province rates. Nothing is invented:
  // only a catalogue installFeeCents ever creates a one-time line.
  const oneTime = q.oneTimeLines.reduce((sum, l) => sum + l.cents, 0);
  if (oneTime > 0) {
    if (rate && cat.settings.priceTaxTreatment !== "inclusive") q.oneTimeTaxes = rate.components.map((c) => ({ name: c.name, cents: pct(oneTime, c.rateBps) }));
    q.oneTimeTotalCents = oneTime + q.oneTimeTaxes.reduce((sum, t) => sum + t.cents, 0);
  }

  // Credits: only when confirmed.
  for (const a of added) {
    const it = a.item;
    if (it.signupCreditCents == null) continue;
    if (it.noCreditProvinces?.includes(input.province)) continue; // credit not offered in this province
    if (!it.creditConfirmed) { q.credits.push({ label: `${it.name} sign-up credit`, cents: it.signupCreditCents, month: it.creditMonth, applied: false, reason: "Not confirmed", itemId: it.id, kind: it.kind }); continue; }
    // A landline credit is ONE one-time credit per quotation, however many lines are quoted.
    const cents = it.kind === "landline" ? it.signupCreditCents : it.signupCreditCents * a.qty;
    q.credits.push({ label: `${it.name} sign-up credit`, cents, month: it.creditMonth, applied: true, itemId: it.id, kind: it.kind });
  }
  for (const a of added) if (a.item.signupCreditCents == null && a.item.kind === "internet" && !a.item.noSignupCredit) q.warnings.push(`${a.item.name}: sign-up credit to be confirmed.`);
  q.appliedCreditsCents = q.credits.filter((c) => c.applied).reduce((s, c) => s + c.cents, 0);

  // Term: the commitment belongs to the internet service. With internet in the
  // quote only the internet lines set the term (mobility has none); otherwise
  // every line that carries a term must agree.
  const termSource = added.some((a) => a.item.kind === "internet") ? added.filter((a) => a.item.kind === "internet") : added;
  const terms = termSource.filter((a) => a.item.termConfirmed && a.item.termMonths != null).map((a) => a.item.termMonths as number);
  const unconfirmedTerm = termSource.some((a) => !a.item.termConfirmed);
  if (terms.length > 0 && !unconfirmedTerm && new Set(terms).size === 1) q.termMonths = terms[0];

  if (input.currentMonthlyBillCents != null && q.errors.length === 0) q.monthlySavingsCents = input.currentMonthlyBillCents - q.monthlyTotalCents;

  q.optionLabel = q.lines.map((l) => (l.qty > 1 ? `${l.label} x${l.qty}` : l.label)).join(" + ");
  if (provider === "telusmobility" && sel.telusMobility && q.errors.length === 0) {
    const n = sel.telusMobility.lines;
    q.optionLabel = `${TELUS_MOBILITY_PLAN_LABELS[sel.telusMobility.plan]}, ${n} line${n === 1 ? "" : "s"}`;
  }
  q.warnings = [...new Set(q.warnings)];
  return q;
}

// Turns one provider's selection into the list of options to price. Options
// are ALTERNATIVES - the engine never sums prices across options.
//  - combined: one option per internet package, each carrying every selected
//    add-on (mobility lines, landlines); add-ons only when no internet chosen.
//  - separate: every internet package, every mobility plan and the landline
//    is its own option (each with its own quantity).
export function expandOptions(sel: ProviderSelection, cat: Catalogue): ProviderSelection[] {
  // TELUS Business Mobility is one configured quotation (plan type, lines, devices), never alternatives.
  if (sel.telusMobility) return [{ telusMobility: sel.telusMobility }];
  // Options always follow the catalogue display order (lowest to highest speed,
  // then mobility, then landline), never the order packages were clicked.
  const rank = (id: string) => displayRank(cat, id);
  const internetIds = [...new Set([...(sel.internetIds ?? []), ...(sel.internetId ? [sel.internetId] : [])])].sort((a, b) => rank(a) - rank(b));
  const mobile = (sel.mobileLines ?? []).filter((m) => m.qty > 0).sort((a, b) => rank(a.planId) - rank(b.planId));
  const landline = sel.landlineQty && sel.landlineQty > 0 ? sel.landlineQty : 0;
  if (sel.layout === "separate") {
    const opts: ProviderSelection[] = [
      ...internetIds.map((id) => ({ internetId: id })),
      ...mobile.map((m) => ({ mobileLines: [m] })),
      ...(landline ? [{ landlineQty: landline }] : []),
    ];
    return opts.length ? opts : [{}];
  }
  const addOns = { mobileLines: mobile, landlineQty: landline };
  if (internetIds.length === 0) return [addOns];
  return internetIds.map((id) => ({ internetId: id, ...addOns }));
}

export function buildQuote(input: QuoteInput, cat: Catalogue): QuoteResult {
  if (!QUOTE_PROVINCE_CODES.includes(input.province) || (cat.settings.standbyProvinces.includes(input.province) && !(input.mode === "telusmobility" && TELUS_MOBILITY_STANDBY_EXEMPT.includes(input.province)))) {
    return { province: input.province, quotes: [], cheaper: null, disclaimer: QUOTE_DISCLAIMER, issuable: false, notice: `${input.province} is not open for quoting.` };
  }
  // Side by side: only providers that have something quotable in this province
  // (e.g. no confirmed Rogers plan in Alberta -> a Bell quotation only).
  const addressType: AddressType = input.addressType === "residential" ? "residential" : "commercial";
  // Residential service address: Rogers Xfinity Residential only, Alberta and British Columbia.
  if (addressType === "residential" && input.mode !== "rogers") {
    return { province: input.province, quotes: [], cheaper: null, disclaimer: QUOTE_DISCLAIMER, issuable: false, notice: "Residential service addresses are quoted with Rogers Xfinity Residential only." };
  }
  const providers: ProviderKey[] =
    input.mode === "compare" ? (["bell", "rogers"] as ProviderKey[]).filter((p) => providerAvailableIn(cat, p, input.province, input.asOf, addressType)) : [input.mode];
  if (addressType === "residential" && !providerAvailableIn(cat, "rogers", input.province, input.asOf, "residential")) {
    return { province: input.province, quotes: [], cheaper: null, disclaimer: QUOTE_DISCLAIMER, issuable: false, notice: `Rogers Xfinity Residential is offered in Alberta and British Columbia only, not ${input.province}.` };
  }
  if (providers.length === 0) return { province: input.province, quotes: [], cheaper: null, disclaimer: QUOTE_DISCLAIMER, issuable: false, notice: `No plans are available to quote in ${input.province}.` };
  let truncated = false;
  const quotes = providers.flatMap((p) => {
    const options = expandOptions(input.selections[p] ?? {}, cat);
    if (options.length > MAX_QUOTE_OPTIONS) truncated = true;
    return options.slice(0, MAX_QUOTE_OPTIONS).map((sel) => quoteProvider(p, input, cat, sel));
  });
  let cheaper: QuoteResult["cheaper"] = null;
  // A cheaper-provider verdict only makes sense for exactly one option each.
  if (quotes.length === 2 && quotes[0].provider !== quotes[1].provider && quotes.every((q) => q.errors.length === 0)) {
    const [b, r] = quotes;
    cheaper = b.monthlyTotalCents === r.monthlyTotalCents ? "tie" : b.monthlyTotalCents < r.monthlyTotalCents ? "bell" : "rogers";
  }
  const taxConfirmed = quotes.length > 0 && quotes.every((q) => taxRateConfirmedFor(cat.taxRates.find((t) => t.province === input.province), q.provider)) && cat.settings.priceTaxTreatmentConfirmed;
  const issuable = taxConfirmed && quotes.every((q) => q.errors.length === 0 && q.lines.length > 0);
  return {
    province: input.province, quotes, cheaper, disclaimer: QUOTE_DISCLAIMER, issuable, ...(truncated ? { truncated } : {}),
    notice: taxConfirmed ? undefined : "Taxes for this province must be confirmed by an administrator before a quote can be issued to a customer.",
  };
}

// Human-facing reference, e.g. WQ-2026-000123. The numeric part comes from a
// database sequence once Phase 4 is approved; the format lives here so it is
// tested and stable.
export function formatQuoteRef(year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) throw new Error("Quote sequence must be a positive integer.");
  return `WQ-${year}-${String(seq).padStart(6, "0")}`;
}

export function parseQuoteRef(ref: string): { year: number; seq: number } | null {
  const m = /^WQ-(\d{4})-(\d{6,})$/.exec(ref.trim());
  return m ? { year: Number(m[1]), seq: Number(m[2]) } : null;
}

export const QUOTE_STATUSES = ["draft", "sent", "delivered", "opened", "accepted", "declined", "expired"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

// Email-tracking driven states only move forward (opened never goes back to
// sent when a late webhook arrives); accepted/declined/expired are final.
const QUOTE_RANK: Record<QuoteStatus, number> = { draft: 0, sent: 1, delivered: 2, opened: 3, accepted: 4, declined: 4, expired: 4 };
export function nextQuoteStatus(current: QuoteStatus, incoming: QuoteStatus): QuoteStatus {
  if (QUOTE_RANK[current] === 4) return current;
  return QUOTE_RANK[incoming] > QUOTE_RANK[current] ? incoming : current;
}
