// Pure model of a customer quotation document. The PDF renderer and the email
// body are both generated from this, so what the customer reads in the email
// and in the PDF can never disagree. Prices always come from the quote engine
// run against the catalogue - never from client-supplied numbers.
import { formatCents, itemsFor, TELUS_MOBILITY_PLAN_LABELS, type AddressType, type Catalogue, type PlanFeature, type ProviderKey, type ProvinceCode } from "./catalogue";
import { buildQuote, type ProviderQuote, type QuoteInput, type QuoteResult } from "./quote-engine";
import { brandLinesHtml, ROGERS_XFINITY_CROSS_SELL_NOTE, ROGERS_XFINITY_LOGO_ASSET, ROGERS_XFINITY_NAME, ROGERS_XFINITY_NOTICE, TELECOM_BRAND_LINES, TELUS_BRAND_LINES, TELUS_GREEN, TELUS_NOT_AUTHORIZED_NOTICE, TELUS_MOBILITY_BRAND_LINES, TELUS_MOBILITY_BYOD_NOTE, TELUS_MOBILITY_DEALER_NOTICE, TELUS_MOBILITY_NOTICE, TELECOM_CONTRACT_TERM_MONTHS, TELECOM_INTERNET_BENEFITS, TELECOM_LOGO_ASSETS, TELECOM_NOT_DEALER_NOTICE, TELECOM_PROVIDERS } from "./config";
import { applicablePromotions, creditText, oneTimeBillCreditText, oneTimeCreditText, promotionNotice, type Promotion, type PromotionNotice } from "./promotions";

export type QuoteCustomer = {
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  serviceAddress: string;
  city: string;
};

export type QuoteDocRow = { label: string; value: string };
// A benefit line: `strike` (if set) is the original price shown struck through
// before the value; `free` marks a value to show in green.
export type QuoteBenefitItem = QuoteDocRow & { strike?: string; free?: boolean };

export type QuoteDocProvider = {
  provider: ProviderKey;
  providerName: string;
  accent: string;
  internetRows: QuoteDocRow[]; // speed, monthly cost, term, credit
  lines: { label: string; qty: number; total: string }[];
  discounts: { label: string; amount: string }[];
  subtotal: string;
  taxes: { name: string; amount: string }[];
  monthlyTotal: string;
  credits: { text: string; applied: boolean }[];
  savingsText: string | null;
  term: string;
  notes: string[]; // warnings the customer should see (e.g. unconfirmed items)
  errors: string[];
  // Alternatives: each option is its own entry; they are never added together.
  // Shown under internet options only (never landline or mobility-only options).
  benefits?: { heading: string; items: QuoteBenefitItem[] };
  // Rogers Western Canada bundled pricing: the cellphone/landline requirement, in
  // the customer's words. Shown on screen, in the PDF and in the email.
  bundleNotice?: string;
  // Rogers Xfinity Residential: residential-address / eligibility notice.
  residentialNotice?: string;
  // TELUS Business Mobility: availability / BYOD notice. Optional so older frozen quotations still render.
  mobilityNotice?: string;
  // Branding: "xfinity" = Rogers Xfinity logo (residential internet, AB/BC only).
  brand?: "xfinity";
  optionLabel?: string;
  optionIndex?: number; // 1-based within this provider
  optionCount?: number; // options for this provider
  oneTime?: { rows: { label: string; amount: string }[]; taxes: { name: string; amount: string }[]; total: string };
  // Mobility / landline plan features (e.g. the Rogers $55 plan's unlimited
  // calling to 27 countries, highlighted). Optional so older frozen quotations still render.
  planDetails?: { plan: string; features: PlanFeature[] }[];
  // One-time bill credits on non-internet services (Bell Business Landline).
  // Shown in green; never deducted from the monthly price above.
  billCredits?: { text: string; note: string }[];
  // Informational provider promotions (never change the totals above).
  // Optional so quotations frozen before promotions existed still render.
  promotions?: PromotionNotice[];
};

export type QuoteDocument = {
  ref: string;
  issuedOn: string; // yyyy-mm-dd
  validUntil: string | null;
  province: ProvinceCode;
  customer: QuoteCustomer;
  mode: QuoteInput["mode"];
  providers: QuoteDocProvider[];
  comparison: string | null;
  // Preview documents are watermarked and can never be emailed.
  isPreview: boolean;
  previewReason: string | null;
  disclaimer: string;
  dealerNotice: string;
  brandLines?: string[];
  // Shown when any provider has more than one option.
  alternativesNote?: string;
  // The builder inputs, so a quotation can be revised later. Never contains
  // commission or other admin-only data.
  request?: QuoteRequestSnapshot;
  // Reference of the quotation this one revises, if any.
  revisionOf?: string;
};

export type QuoteRequestSnapshot = {
  // TELUS quotes only: an agent/admin confirmed business eligibility and authorization.
  telusBusinessConfirmed?: boolean;
  province: ProvinceCode;
  mode: QuoteInput["mode"];
  selections: QuoteInput["selections"];
  currentMonthlyBillCents?: number | null;
  // Rogers Xfinity Residential (absent = commercial, as for every earlier quotation).
  addressType?: AddressType;
  xfinityCrossSell?: boolean;
  xfinityCrossSellConfirmed?: boolean;
};

export const ROGERS_BUNDLE_NOTICE =
  "Bundled pricing requires an active Rogers cellphone or landline service. The charge for that service is not included in the internet price and is shown and billed separately.";
export const BILL_CREDIT_NOT_DEDUCTED_NOTE = "This one-time credit is applied to your bill; it is not deducted from the monthly price.";

// The standard branding block and dealer notice are ALWAYS rendered from the
// current configuration, so a quotation frozen before a branding change is
// still sent (or re-sent) with the standard branding.
// The signature starts with the sending agent's name, but never repeats the
// company: an account whose display name is "Winsalot Corp." adds no extra line.
export function signatureSenderLines(senderName: string): string[] {
  const name = senderName.trim();
  return !name || /^winsalot(\s+corp\.?)?$/i.test(name) ? [] : [name];
}

export function standardBrandLines(doc?: Pick<QuoteDocument, "providers">): string[] {
  // A TELUS-only quotation never carries the Bell/Rogers "sales partner" line.
  if (isMobilityOnly(doc)) return [...TELUS_MOBILITY_BRAND_LINES];
  return isTelusOnly(doc) ? [...TELUS_BRAND_LINES] : [...TELECOM_BRAND_LINES];
}

export function isMobilityOnly(doc?: Pick<QuoteDocument, "providers">): boolean {
  return !!doc && doc.providers.length > 0 && doc.providers.every((p) => p.provider === "telusmobility");
}

export function isTelusOnly(doc?: Pick<QuoteDocument, "providers">): boolean {
  // TELUS Internet and TELUS Business Mobility share the TELUS footer and not-authorized wording.
  return !!doc && doc.providers.length > 0 && doc.providers.every((p) => p.provider === "telus" || p.provider === "telusmobility");
}

// Footer / closing notice: TELUS-only quotes use the not-authorized wording.
export function dealerNoticeFor(doc: Pick<QuoteDocument, "providers">): string {
  if (isMobilityOnly(doc)) return TELUS_MOBILITY_DEALER_NOTICE;
  return isTelusOnly(doc) ? TELUS_NOT_AUTHORIZED_NOTICE : TELECOM_NOT_DEALER_NOTICE;
}

export const ALTERNATIVES_NOTE = "The options below are alternatives - please choose one. Their monthly prices are not added together.";

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// "36-month term" for a quote with a commitment; with other services alongside
// it, the commitment is stated to apply to the internet service only. Mobility-only
// quotes carry no term at all (empty string).
function quoteTermText(q: ProviderQuote): string {
  if (!q.termMonths) return "";
  const hasInternet = q.lines.some((l) => l.kind === "internet");
  const hasOther = q.lines.some((l) => l.kind !== "internet");
  return `${q.termMonths}-month term${hasInternet && hasOther ? " (internet service only)" : ""}`;
}

export function buildQuoteDocument(args: {
  ref: string;
  issuedOn: string;
  validityDays: number | null;
  customer: QuoteCustomer;
  input: QuoteInput;
  catalogue: Catalogue;
  promotions?: Promotion[];
  revisionOf?: string;
  telusBusinessConfirmed?: boolean;
}): QuoteDocument {
  const { input, catalogue } = args;
  const result: QuoteResult = buildQuote(input, catalogue);
  const perProvider = new Map<ProviderKey, number>();
  for (const q of result.quotes) perProvider.set(q.provider, (perProvider.get(q.provider) ?? 0) + 1);
  const seen = new Map<ProviderKey, number>();
  const providers: QuoteDocProvider[] = result.quotes.map((q) => {
    const meta = TELECOM_PROVIDERS[q.provider];
    const optionIndex = (seen.get(q.provider) ?? 0) + 1;
    seen.set(q.provider, optionIndex);
    const optionCount = perProvider.get(q.provider) ?? 1;
    const internetId = q.internetId;
    const internet = internetId ? itemsFor(catalogue, q.provider, "internet", input.province, input.asOf, input.addressType === "residential" ? "residential" : "commercial").find((i) => i.id === internetId) : undefined;
    const internetRows: QuoteDocRow[] = internet
      ? [
          { label: "Internet speed", value: internet.speedText ? internet.speedText : internet.speedMbps ? (internet.speedMbps >= 1000 ? `${internet.speedMbps / 1000} Gbps` : `${internet.speedMbps} Mbps`) : internet.name },
          ...(internet.line === "xfinity" ? [{ label: "Pricing", value: !input.xfinityCrossSell ? "Without cross-sell" : input.xfinityCrossSellConfirmed ? "Cross-sell pricing (eligibility confirmed)" : "Without cross-sell (cross-sell eligibility not confirmed)" }] : []),
          ...(internet.pricingType ? [{ label: "Pricing", value: internet.pricingType === "bundled" ? "Bundled internet (requires Rogers cellphone or landline)" : "Internet only" }] : []),
          { label: input.addressType === "residential" && internet.line === "xfinity" ? "Monthly cost without cross-sell (before tax)" : "Monthly cost (before tax)", value: formatCents(internet.monthlyCents) },
          ...(internet.regularMonthlyCents ? [{ label: "Regular price (before tax)", value: formatCents(internet.regularMonthlyCents) }] : []),
          // TELUS: no contract commitment is stated until TELUS confirms one.
          ...(q.provider === "telus" || internet.line === "xfinity" ? [] : [{ label: "Contract length", value: internet.termMonths && internet.termConfirmed ? `${internet.termMonths} months` : `${TELECOM_CONTRACT_TERM_MONTHS} months` }]),
          ...(internet.noSignupCredit ? [] : [{
            label: "Promotional credit",
            value:
              internet.signupCreditCents && internet.creditConfirmed
                ? internet.creditMonth === 2 ? creditText(internet.signupCreditCents) : `${formatCents(internet.signupCreditCents)}${internet.creditMonth ? ` applied in month ${internet.creditMonth}` : ""}`
                : internet.signupCreditCents
                  ? "To be confirmed"
                  : "None",
          }]),
        ]
      : [];
    // TELUS Business Mobility summary (rendered by the same row layout as the internet rows).
    const tm = q.provider === "telusmobility" ? input.selections.telusmobility?.telusMobility : undefined;
    if (tm && q.errors.length === 0) {
      internetRows.push({ label: "Plan type", value: TELUS_MOBILITY_PLAN_LABELS[tm.plan] }, { label: "Number of lines", value: String(tm.lines) });
    }
    const applicablePromos = applicablePromotions(args.promotions ?? [], { provider: q.provider, province: input.province, internetId: internetId ?? undefined, asOf: input.asOf, residential: internet?.line === "xfinity" });
    const promoNotices = applicablePromos.map(promotionNotice);
    // Internet credits (Bell CA$350, Rogers CA$600) are shown in the same green
    // one-time credit box as the Bell Landline credit - once, never in the price.
    const internetBillCredits = [
      ...q.credits.filter((c) => c.kind === "internet" && c.applied).map((c) => ({ text: oneTimeCreditText(c.cents), note: BILL_CREDIT_NOT_DEDUCTED_NOTE })),
      ...applicablePromos.map((p) => ({ text: oneTimeBillCreditText(p.amountCents), note: BILL_CREDIT_NOT_DEDUCTED_NOTE })),
    ];
    if (internetBillCredits.length) {
      const i = internetRows.findIndex((r) => r.label === "Promotional credit");
      if (i >= 0) internetRows.splice(i, 1);
    }
    // Benefits block: internet options only. The waived installation fee is shown, never totalled.
    const creditRow = internetRows.find((r) => r.label === "Promotional credit")?.value;
    const hasRealCredit = !!creditRow && creditRow !== "None" && creditRow !== "To be confirmed";
    // Bell/Rogers only: TELUS installation/modem terms are not confirmed, so none are claimed.
    const benefits = internet && q.provider !== "telus" && internet.line !== "xfinity"
      ? {
          heading: TELECOM_INTERNET_BENEFITS.heading,
          items: [
            { label: TELECOM_INTERNET_BENEFITS.modem, value: "FREE", free: true },
            { label: TELECOM_INTERNET_BENEFITS.installLabel, strike: formatCents(TELECOM_INTERNET_BENEFITS.installWaivedCents[q.provider as "bell" | "rogers"]), value: "FREE", free: true },
            ...(hasRealCredit ? [{ label: "Promotional bill credit", value: creditRow as string }] : []),
          ],
        }
      : undefined;
    const planDetails = q.lines
      .map((l) => ({ plan: l.qty > 1 ? `${l.label} x ${l.qty}` : l.label, features: catalogue.items.find((i) => i.id === l.itemId)?.features ?? [] }))
      .filter((d) => d.features.length > 0);
    const isBillCredit = (c: (typeof q.credits)[number]) => (c.kind === "landline" || c.kind === "internet") && c.applied;
    const billCredits = [
      ...internetBillCredits,
      ...q.credits.filter((c) => c.kind === "landline" && c.applied).map((c) => ({ text: oneTimeCreditText(c.cents), note: BILL_CREDIT_NOT_DEDUCTED_NOTE })),
    ];
    return {
      provider: q.provider,
      providerName: internet?.line === "xfinity" ? ROGERS_XFINITY_NAME : meta.name,
      accent: meta.accent,
      internetRows,
      lines: q.lines.map((l) => ({ label: l.label, qty: l.qty, total: formatCents(l.totalCents) })),
      discounts: q.discounts.map((d) => ({ label: d.label, amount: `-${formatCents(Math.abs(d.cents))}` })),
      subtotal: formatCents(q.subtotalCents),
      taxes: q.taxes.map((t) => ({ name: t.name, amount: formatCents(t.cents) })),
      monthlyTotal: formatCents(q.monthlyTotalCents),
      credits: q.credits.filter((c) => !isBillCredit(c)).map((c) => ({ text: `${c.label}: ${formatCents(c.cents)}${c.month === 2 ? " - applied to your second invoice" : c.month ? ` (month ${c.month})` : ""}${c.applied ? "" : " - not applied until confirmed"}`, applied: c.applied })),
      savingsText:
        q.monthlySavingsCents == null ? null : `${q.monthlySavingsCents >= 0 ? "Saves" : "Costs"} ${formatCents(Math.abs(q.monthlySavingsCents))} per month compared with your current bill`,
      term: quoteTermText(q),
      // The provider's promotion stands in for the "sign-up credit to be confirmed" note.
      notes: promoNotices.length ? q.warnings.filter((w) => !/sign-up credit to be confirmed/.test(w)) : q.warnings,
      errors: q.errors,
      promotions: [],
      ...(planDetails.length ? { planDetails } : {}),
      ...(billCredits.length ? { billCredits } : {}),
      ...(benefits ? { benefits } : {}),
      ...(internet?.pricingType === "bundled" ? { bundleNotice: ROGERS_BUNDLE_NOTICE } : {}),
      ...(q.provider === "telusmobility" ? { mobilityNotice: tm?.plan === "byod" ? `${TELUS_MOBILITY_BYOD_NOTE} ${TELUS_MOBILITY_NOTICE}` : TELUS_MOBILITY_NOTICE } : {}),
      ...(internet?.line === "xfinity" ? { brand: "xfinity" as const, residentialNotice: `${ROGERS_XFINITY_NOTICE} ${ROGERS_XFINITY_CROSS_SELL_NOTE}` } : {}),
      optionLabel: q.optionLabel,
      optionIndex,
      optionCount,
      ...(q.oneTimeTotalCents > 0
        ? {
            oneTime: {
              rows: q.oneTimeLines.map((l) => ({ label: `${l.label}${l.qty > 1 ? ` x ${l.qty}` : ""}`, amount: formatCents(l.cents) })),
              taxes: q.oneTimeTaxes.map((t) => ({ name: t.name, amount: formatCents(t.cents) })),
              total: formatCents(q.oneTimeTotalCents),
            },
          }
        : {}),
    };
  });
  const comparison =
    result.cheaper && result.cheaper !== "tie"
      ? `${TELECOM_PROVIDERS[result.cheaper].name} has the lower monthly total for the selected services.`
      : result.cheaper === "tie"
        ? "Both providers have the same monthly total for the selected services."
        : null;
  return {
    ref: args.ref,
    issuedOn: args.issuedOn,
    validUntil: args.validityDays ? addDays(args.issuedOn, args.validityDays) : null,
    province: input.province,
    customer: args.customer,
    mode: input.mode,
    providers,
    comparison,
    isPreview: !result.issuable,
    previewReason: result.issuable ? null : (result.notice ?? "This quotation has errors or missing selections."),
    disclaimer: result.disclaimer,
    dealerNotice: dealerNoticeFor({ providers }),
    brandLines: standardBrandLines({ providers }),
    ...(providers.some((p) => (p.optionCount ?? 1) > 1) ? { alternativesNote: ALTERNATIVES_NOTE } : {}),
    ...(args.revisionOf ? { revisionOf: args.revisionOf } : {}),
    request: { province: input.province, mode: input.mode, selections: input.selections, currentMonthlyBillCents: input.currentMonthlyBillCents ?? null, ...(args.telusBusinessConfirmed ? { telusBusinessConfirmed: true } : {}), ...(input.addressType === "residential" ? { addressType: "residential" as const, xfinityCrossSell: input.xfinityCrossSell === true, xfinityCrossSellConfirmed: input.xfinityCrossSellConfirmed === true } : {}) },
  };
}

// Customer fields required before a quote may be emailed.
export function validateCustomer(c: QuoteCustomer, residential = false): string[] {
  const errs: string[] = [];
  // A residential customer (not a home-based business) has no business name.
  if (!residential && !c.businessName.trim()) errs.push("Business name is required.");
  if (!c.contactName.trim()) errs.push("Contact name is required.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())) errs.push("A valid email address is required.");
  if (!c.serviceAddress.trim()) errs.push("Service address is required.");
  return errs;
}

// A quote may be emailed only if it is not a preview and the customer is valid.
export function canEmailQuote(doc: QuoteDocument): { ok: boolean; reasons: string[] } {
  const residential = doc.request?.addressType === "residential";
  const reasons = [...validateCustomer(doc.customer, residential)];
  if (residential && doc.request?.xfinityCrossSell && !doc.request?.xfinityCrossSellConfirmed) {
    reasons.push("Cross-sell pricing was selected but cross-sell eligibility is not confirmed. Confirm eligibility or choose Without cross-sell.");
  }
  if (doc.isPreview) reasons.push(doc.previewReason ?? "This quotation is a preview.");
  if (doc.providers.length === 0) reasons.push("The quotation has no services.");
  if (doc.providers.some((p) => p.provider === "telus") && !doc.request?.telusBusinessConfirmed) {
    reasons.push("TELUS quotations require confirmation of business eligibility and authorization before they can be sent.");
  }
  for (const p of doc.providers) if (p.errors.length) reasons.push(...p.errors);
  return { ok: reasons.length === 0, reasons };
}

function optionTitle(p: QuoteDocProvider): string {
  if ((p.optionCount ?? 1) <= 1) return p.providerName;
  return `${p.providerName} - Option ${p.optionIndex} of ${p.optionCount}${p.optionLabel ? ` (${p.optionLabel})` : ""}`;
}

// Title Case subject naming the provider(s) actually quoted; the unique
// quotation reference is kept, e.g. "Your Bell & Rogers Business Quotation WQ-2026-000001".
export function quoteEmailSubject(doc: Pick<QuoteDocument, "ref" | "providers" | "request">): string {
  if (doc.request?.addressType === "residential") return `Your ${ROGERS_XFINITY_NAME} Quotation ${doc.ref}`;
  const keys = new Set(doc.providers.map((p) => p.provider));
  const who = keys.has("bell") && keys.has("rogers") ? "Bell & Rogers" : keys.has("telusmobility") ? "TELUS Mobility" : keys.has("telus") ? "TELUS" : keys.has("rogers") ? "Rogers" : "Bell";
  return `Your ${who} Business Quotation ${doc.ref}`;
}

// Plain-text email body (also the plain-text part of the HTML email).
export function buildQuoteEmailText(doc: QuoteDocument, senderName: string, opts: { unsubscribeUrl?: string } = {}): { subject: string; body: string } {
  const names = [...new Set(doc.providers.map((p) => p.providerName))].join(" and ");
  const brand = standardBrandLines(doc);
  const promos = doc.providers.flatMap((p) => (p.promotions ?? []).map((n) => n.detail));
  const lines = [
    `Hello ${doc.customer.contactName},`,
    "",
    `Thank you for your interest. Your ${doc.request?.addressType === "residential" ? "" : "business "}quotation (${doc.ref}) for ${names} is attached as a PDF.`,
    "",
    ...(doc.alternativesNote ? [doc.alternativesNote, ""] : []),
    ...doc.providers.flatMap((p) => [
      `${optionTitle(p)}: ${p.subtotal} per month before tax${p.taxes.length ? ` + ${p.taxes.map((t) => `${t.name} ${t.amount}`).join(" + ")}` : ""} = ${p.monthlyTotal} per month after tax${p.term ? ` (${p.term})` : ""}${p.oneTime ? `; one-time charges ${p.oneTime.total} including tax${p.residentialNotice ? ` (${p.oneTime.rows.map((r) => `${r.label.toLowerCase()} ${r.amount} before tax`).join(", ")})` : ""}` : ""}.`,
      ...(p.provider === "telusmobility" ? p.lines.map((l) => `  ${l.label} x ${l.qty}: ${l.total} per month before tax`) : []),
      ...(p.planDetails ?? []).flatMap((d) => [`  ${d.plan}:`, ...d.features.map((f) => `  - ${f.highlight ? `**${f.text}**` : f.text}`)]),
      ...(p.bundleNotice ? [`  - ${p.bundleNotice}`] : []),
      ...(p.residentialNotice ? [`  - ${p.residentialNotice}`] : []),
      ...(p.mobilityNotice ? [`  - ${p.mobilityNotice}`] : []),
      ...(p.billCredits ?? []).map((c) => `  - ${c.text}. ${c.note}`),
      ...(p.benefits ? [`  ${p.benefits.heading}:`, ...p.benefits.items.map((i) => `  - ${i.label} - ${i.strike ? `${i.strike} ` : ""}${i.value}`)] : []),
    ]),
    ...(doc.comparison ? ["", doc.comparison] : []),
    ...(promos.length ? ["", ...promos] : []),
    ...(doc.validUntil ? ["", `This quotation is valid until ${doc.validUntil}.`] : []),
    "",
    doc.disclaimer,
    "",
    "Reply to this email with any questions, or to let us know you would like to proceed.",
    "",
    ...signatureSenderLines(senderName),
    ...brand,
    "",
    dealerNoticeFor(doc),
    ...(opts.unsubscribeUrl ? ["", `To stop receiving emails from us, unsubscribe: ${opts.unsubscribeUrl}`] : []),
  ];
  return { subject: quoteEmailSubject(doc), body: lines.join("\n") };
}

const esc = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Branded HTML email: Winsalot header, provider logos (absolute URLs under
// `siteUrl`), per-provider price summary, promotion highlight, brand lines,
// not-a-dealer notice and an unsubscribe link. Mirrors buildQuoteEmailText.
export function buildQuoteEmailHtml(doc: QuoteDocument, senderName: string, opts: { siteUrl: string; unsubscribeUrl?: string }): string {
  const brand = standardBrandLines(doc);
  const site = opts.siteUrl.replace(/\/$/, "");
  const cards = doc.providers
    .map((p) => {
      const meta = TELECOM_PROVIDERS[p.provider];
      const promos = (p.promotions ?? []).map((n) => `<div style="font-size:12px;color:#475569;margin-top:4px">${esc(n.detail)}</div>`).join("");
      const oneTime = p.oneTime
        ? `<table style="width:100%;font-size:13px;border-collapse:collapse;margin-top:8px"><tr><td colspan="2" style="color:#475569;padding-bottom:2px">One-time charges</td></tr>${p.oneTime.rows.map((r) => `<tr><td style="padding:2px 0">${esc(r.label)}</td><td style="text-align:right">${esc(r.amount)}</td></tr>`).join("")}<tr><td><strong>One-time total (incl. tax)</strong></td><td style="text-align:right"><strong>${esc(p.oneTime.total)}</strong></td></tr></table>`
        : "";
      const benefits = p.benefits
        ? `<div style="margin-top:8px;padding:8px;background:#f8fafc;border-left:3px solid ${meta.accent};border-radius:4px"><div style="font-size:13px;font-weight:bold;margin-bottom:4px">${esc(p.benefits.heading)}</div>${p.benefits.items.map((i) => `<div style="font-size:13px">${esc(i.label)} &mdash; ${i.strike ? `<s style="color:#64748b">${esc(i.strike)}</s> ` : ""}<strong${i.free ? ' style="color:#15803d"' : ""}>${esc(i.value)}</strong></div>`).join("")}</div>`
        : "";
      const planDetails = (p.planDetails ?? [])
        .map(
          (d) =>
            `<div style="margin-top:8px"><div style="font-size:13px;font-weight:bold">${esc(d.plan)}</div>${d.features
              .map((f) =>
                f.highlight
                  ? `<div style="font-size:13px;margin-top:3px;padding:4px 8px;background:#ecfdf5;border-left:3px solid #15803d;color:#14532d;font-weight:bold">&#9733; ${esc(f.text)}</div>`
                  : `<div style="font-size:13px;color:#334155">&bull; ${esc(f.text)}</div>`,
              )
              .join("")}</div>`,
        )
        .join("");
      const bundleNotice = p.bundleNotice ? `<div style="margin-top:8px;padding:8px;background:#fffbeb;border-left:3px solid #b45309;font-size:12px;color:#78350f">${esc(p.bundleNotice)}</div>` : "";
      const residentialNotice = p.residentialNotice ? `<div style="margin-top:8px;padding:8px;background:#f8fafc;border-left:3px solid ${meta.accent};font-size:12px;color:#334155">${esc(p.residentialNotice)}</div>` : "";
      const mobilityNotice = p.mobilityNotice ? `<div style="margin-top:8px;padding:8px;background:#f8fafc;border-left:3px solid ${meta.accent};font-size:12px;color:#334155">${esc(p.mobilityNotice)}</div>` : "";
      const billCredits = (p.billCredits ?? [])
        .map((c) => `<div style="margin-top:8px;padding:8px;background:#ecfdf5;border:2px solid #15803d;border-radius:6px"><div style="font-size:14px;font-weight:bold;color:#15803d">${esc(c.text)}</div><div style="font-size:12px;color:#14532d;margin-top:2px">${esc(c.note)}</div></div>`)
        .join("");
      const priceRows = `<tr><td style="padding-top:6px;color:#475569">Monthly price (before tax)</td><td style="padding-top:6px;text-align:right">${esc(p.subtotal)}</td></tr>${p.taxes.map((t) => `<tr><td style="padding:2px 0;color:#475569">${esc(t.name)}</td><td style="padding:2px 0;text-align:right">${esc(t.amount)}</td></tr>`).join("")}`;
      // TELUS Business Mobility: itemize plan lines and device charges so the email matches the PDF.
      const lineRows = p.provider === "telusmobility" ? p.lines.map((l) => `<tr><td style="padding:2px 0;color:#475569">${esc(l.label)} &times; ${l.qty}</td><td style="padding:2px 0;text-align:right">${esc(l.total)}</td></tr>`).join("") : "";
      const rows = p.internetRows.map((r) => `<tr><td style="padding:2px 0;color:#475569">${esc(r.label)}</td><td style="padding:2px 0;text-align:right">${esc(r.value)}</td></tr>`).join("") + lineRows + priceRows;
      return `<div style="border:1px solid #e2e8f0;border-top:4px solid ${meta.accent};border-radius:8px;padding:14px;margin:12px 0">
<img src="${site}${p.brand === "xfinity" ? ROGERS_XFINITY_LOGO_ASSET : TELECOM_LOGO_PATH[p.provider]}" alt="${esc(p.provider === "telus" || p.provider === "telusmobility" ? "TELUS" : p.providerName)}" height="${p.brand === "xfinity" ? 64 : 32}" style="height:${p.brand === "xfinity" ? 64 : 32}px;width:auto;max-width:100%;display:block;margin-bottom:8px;background:#ffffff;border:0">${p.provider === "telus" || p.provider === "telusmobility" ? `<div style="height:3px;background:${TELUS_GREEN};margin:-2px 0 8px"></div>` : ""}
${p.residentialNotice ? `<div style="font-size:15px;font-weight:bold;color:${meta.accent};margin-bottom:6px">${esc(p.providerName)}</div>` : ""}
${(p.optionCount ?? 1) > 1 ? `<div style="font-size:13px;font-weight:bold;margin-bottom:6px">Option ${p.optionIndex} of ${p.optionCount}${p.optionLabel ? ` - ${esc(p.optionLabel)}` : ""}</div>` : ""}
<table style="width:100%;font-size:14px;border-collapse:collapse">${rows}<tr><td style="padding-top:6px"><strong>Monthly total (after tax)</strong></td><td style="padding-top:6px;text-align:right"><strong>${esc(p.monthlyTotal)}</strong></td></tr></table>
${planDetails}${bundleNotice}${residentialNotice}${mobilityNotice}${benefits}${oneTime}${billCredits}${p.term ? `<div style="font-size:12px;color:#475569;margin-top:4px">${esc(p.term)}</div>` : ""}${promos}</div>`;
    })
    .join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1e293b">
<div style="border-bottom:3px solid #1e3a8a;padding-bottom:8px;margin-bottom:12px"><strong style="font-size:18px;color:#1e3a8a">${esc(brand[0] ?? "Winsalot Corp.")}</strong>${brand[1] ? `<div style="font-size:13px;color:#475569;margin-top:2px">${esc(brand[1])}</div>` : ""}</div>
<p>Hello ${esc(doc.customer.contactName)},</p>
<p>Thank you for your interest. Your ${doc.request?.addressType === "residential" ? "" : "business "}quotation <strong>${esc(doc.ref)}</strong> is below and attached as a PDF.</p>
${doc.alternativesNote ? `<p style="font-size:13px;background:#f1f5f9;padding:8px;border-radius:6px"><strong>${esc(doc.alternativesNote)}</strong></p>` : ""}
${cards}
${doc.comparison ? `<p><strong>${esc(doc.comparison)}</strong></p>` : ""}
${doc.validUntil ? `<p style="font-size:13px">This quotation is valid until ${esc(doc.validUntil)}.</p>` : ""}
<p style="font-size:12px;color:#475569">${esc(doc.disclaimer)}</p>
<p>Reply to this email with any questions, or to let us know you would like to proceed.</p>
<p>${[...signatureSenderLines(senderName).map(esc), brandLinesHtml(brand, esc)].join("<br>")}</p>
<p style="font-size:11px;color:#94a3b8">${esc(dealerNoticeFor(doc))}</p>
${opts.unsubscribeUrl ? `<p style="font-size:11px;color:#94a3b8"><a href="${esc(opts.unsubscribeUrl)}" style="color:#94a3b8">Unsubscribe</a> from emails from us.</p>` : ""}
</div>`;
}

const TELECOM_LOGO_PATH: Record<ProviderKey, string> = { bell: TELECOM_LOGO_ASSETS.bell ?? "", rogers: TELECOM_LOGO_ASSETS.rogers ?? "", telus: TELECOM_LOGO_ASSETS.telus ?? "", telusmobility: TELECOM_LOGO_ASSETS.telusmobility ?? "" };
