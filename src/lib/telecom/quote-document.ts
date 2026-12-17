// Pure model of a customer quotation document. The PDF renderer and the email
// body are both generated from this, so what the customer reads in the email
// and in the PDF can never disagree. Prices always come from the quote engine
// run against the catalogue - never from client-supplied numbers.
import { formatCents, itemsFor, type Catalogue, type ProviderKey, type ProvinceCode } from "./catalogue";
import { buildQuote, type QuoteInput, type QuoteResult } from "./quote-engine";
import { TELECOM_BRAND_LINES, TELECOM_LOGO_ASSETS, TELECOM_NOT_DEALER_NOTICE, TELECOM_PROVIDERS } from "./config";
import { applicablePromotions, promotionNotice, type Promotion, type PromotionNotice } from "./promotions";

export type QuoteCustomer = {
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  serviceAddress: string;
  city: string;
};

export type QuoteDocRow = { label: string; value: string };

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
};

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function buildQuoteDocument(args: {
  ref: string;
  issuedOn: string;
  validityDays: number | null;
  customer: QuoteCustomer;
  input: QuoteInput;
  catalogue: Catalogue;
  promotions?: Promotion[];
}): QuoteDocument {
  const { input, catalogue } = args;
  const result: QuoteResult = buildQuote(input, catalogue);
  const providers: QuoteDocProvider[] = result.quotes.map((q) => {
    const meta = TELECOM_PROVIDERS[q.provider];
    const sel = input.selections[q.provider];
    const internet = sel?.internetId ? itemsFor(catalogue, q.provider, "internet", input.province, input.asOf).find((i) => i.id === sel.internetId) : undefined;
    const internetRows: QuoteDocRow[] = internet
      ? [
          { label: "Internet speed", value: internet.speedMbps ? (internet.speedMbps >= 1000 ? `${internet.speedMbps / 1000} Gbps` : `${internet.speedMbps} Mbps`) : internet.name },
          { label: "Monthly cost (before tax)", value: formatCents(internet.monthlyCents) },
          { label: "Contract length", value: internet.termMonths && internet.termConfirmed ? `${internet.termMonths} months` : "To be confirmed" },
          {
            label: "Promotional credit",
            value:
              internet.signupCreditCents && internet.creditConfirmed
                ? `${formatCents(internet.signupCreditCents)}${internet.creditMonth ? ` applied in month ${internet.creditMonth}` : ""}`
                : internet.signupCreditCents
                  ? "To be confirmed"
                  : "None",
          },
        ]
      : [];
    const promoNotices = applicablePromotions(args.promotions ?? [], { provider: q.provider, province: input.province, internetId: sel?.internetId, asOf: input.asOf }).map(promotionNotice);
    // Same rows as every provider: the promotional credit row shows the provider's bill credit.
    if (promoNotices.length) {
      const row = internetRows.find((r) => r.label === "Promotional credit");
      const value = promoNotices.map((n) => n.headline).join(", ");
      if (row) row.value = value;
      else internetRows.push({ label: "Promotional credit", value });
    }
    return {
      provider: q.provider,
      providerName: meta.name,
      accent: meta.accent,
      internetRows,
      lines: q.lines.map((l) => ({ label: l.label, qty: l.qty, total: formatCents(l.totalCents) })),
      discounts: q.discounts.map((d) => ({ label: d.label, amount: `-${formatCents(Math.abs(d.cents))}` })),
      subtotal: formatCents(q.subtotalCents),
      taxes: q.taxes.map((t) => ({ name: t.name, amount: formatCents(t.cents) })),
      monthlyTotal: formatCents(q.monthlyTotalCents),
      credits: q.credits.map((c) => ({ text: `${c.label}: ${formatCents(c.cents)}${c.month ? ` (month ${c.month})` : ""}${c.applied ? "" : " - not applied until confirmed"}`, applied: c.applied })),
      savingsText:
        q.monthlySavingsCents == null ? null : `${q.monthlySavingsCents >= 0 ? "Saves" : "Costs"} ${formatCents(Math.abs(q.monthlySavingsCents))} per month compared with your current bill`,
      term: q.termMonths ? `${q.termMonths}-month term` : "Term to be confirmed",
      // The provider's promotion stands in for the "sign-up credit to be confirmed" note.
      notes: promoNotices.length ? q.warnings.filter((w) => !/sign-up credit and contract conditions/.test(w)) : q.warnings,
      errors: q.errors,
      promotions: promoNotices,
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
    dealerNotice: TELECOM_NOT_DEALER_NOTICE,
    brandLines: [...TELECOM_BRAND_LINES],
  };
}

// Customer fields required before a quote may be emailed.
export function validateCustomer(c: QuoteCustomer): string[] {
  const errs: string[] = [];
  if (!c.businessName.trim()) errs.push("Business name is required.");
  if (!c.contactName.trim()) errs.push("Contact name is required.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())) errs.push("A valid email address is required.");
  if (!c.serviceAddress.trim()) errs.push("Service address is required.");
  return errs;
}

// A quote may be emailed only if it is not a preview and the customer is valid.
export function canEmailQuote(doc: QuoteDocument): { ok: boolean; reasons: string[] } {
  const reasons = [...validateCustomer(doc.customer)];
  if (doc.isPreview) reasons.push(doc.previewReason ?? "This quotation is a preview.");
  if (doc.providers.length === 0) reasons.push("The quotation has no services.");
  for (const p of doc.providers) if (p.errors.length) reasons.push(...p.errors);
  return { ok: reasons.length === 0, reasons };
}

// Plain-text email body (also the plain-text part of the HTML email).
export function buildQuoteEmailText(doc: QuoteDocument, senderName: string, opts: { unsubscribeUrl?: string } = {}): { subject: string; body: string } {
  const names = doc.providers.map((p) => p.providerName).join(" and ");
  const brand = doc.brandLines ?? [...TELECOM_BRAND_LINES];
  const promos = doc.providers.flatMap((p) => (p.promotions ?? []).map((n) => n.detail));
  const lines = [
    `Hello ${doc.customer.contactName},`,
    "",
    `Thank you for your interest. Your business quotation (${doc.ref}) for ${names} is attached as a PDF.`,
    "",
    ...doc.providers.map((p) => `${p.providerName}: ${p.monthlyTotal} per month including tax (${p.term}).`),
    ...(doc.comparison ? ["", doc.comparison] : []),
    ...(promos.length ? ["", ...promos] : []),
    ...(doc.validUntil ? ["", `This quotation is valid until ${doc.validUntil}.`] : []),
    "",
    doc.disclaimer,
    "",
    "Reply to this email with any questions, or to let us know you would like to proceed.",
    "",
    senderName,
    ...brand,
    "",
    doc.dealerNotice,
    ...(opts.unsubscribeUrl ? ["", `To stop receiving emails from us, unsubscribe: ${opts.unsubscribeUrl}`] : []),
  ];
  return { subject: `Your business internet quotation ${doc.ref}`, body: lines.join("\n") };
}

const esc = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Branded HTML email: Winsalot header, provider logos (absolute URLs under
// `siteUrl`), per-provider price summary, promotion highlight, brand lines,
// not-a-dealer notice and an unsubscribe link. Mirrors buildQuoteEmailText.
export function buildQuoteEmailHtml(doc: QuoteDocument, senderName: string, opts: { siteUrl: string; unsubscribeUrl?: string }): string {
  const brand = doc.brandLines ?? [...TELECOM_BRAND_LINES];
  const site = opts.siteUrl.replace(/\/$/, "");
  const cards = doc.providers
    .map((p) => {
      const meta = TELECOM_PROVIDERS[p.provider];
      const promos = (p.promotions ?? []).map((n) => `<div style="font-size:12px;color:#475569;margin-top:4px">${esc(n.detail)}</div>`).join("");
      const rows = p.internetRows.map((r) => `<tr><td style="padding:2px 0;color:#475569">${esc(r.label)}</td><td style="padding:2px 0;text-align:right">${esc(r.value)}</td></tr>`).join("");
      return `<div style="border:1px solid #e2e8f0;border-top:4px solid ${meta.accent};border-radius:8px;padding:14px;margin:12px 0">
<img src="${site}${TELECOM_LOGO_PATH[p.provider]}" alt="${esc(p.providerName)}" height="32" style="height:32px;display:block;margin-bottom:8px">
<table style="width:100%;font-size:14px;border-collapse:collapse">${rows}<tr><td style="padding-top:6px"><strong>Monthly total (incl. tax)</strong></td><td style="padding-top:6px;text-align:right"><strong>${esc(p.monthlyTotal)}</strong></td></tr></table>
<div style="font-size:12px;color:#475569;margin-top:4px">${esc(p.term)}</div>${promos}</div>`;
    })
    .join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1e293b">
<div style="border-bottom:3px solid #1e3a8a;padding-bottom:8px;margin-bottom:12px"><strong style="font-size:18px;color:#1e3a8a">${esc(brand[0] ?? "Winsalot Corp.")}</strong></div>
<p>Hello ${esc(doc.customer.contactName)},</p>
<p>Thank you for your interest. Your business quotation <strong>${esc(doc.ref)}</strong> is below and attached as a PDF.</p>
${cards}
${doc.comparison ? `<p><strong>${esc(doc.comparison)}</strong></p>` : ""}
${doc.validUntil ? `<p style="font-size:13px">This quotation is valid until ${esc(doc.validUntil)}.</p>` : ""}
<p style="font-size:12px;color:#475569">${esc(doc.disclaimer)}</p>
<p>Reply to this email with any questions, or to let us know you would like to proceed.</p>
<p>${esc(senderName)}<br>${brand.map(esc).join("<br>")}</p>
<p style="font-size:11px;color:#94a3b8">${esc(doc.dealerNotice)}</p>
${opts.unsubscribeUrl ? `<p style="font-size:11px;color:#94a3b8"><a href="${esc(opts.unsubscribeUrl)}" style="color:#94a3b8">Unsubscribe</a> from emails from us.</p>` : ""}
</div>`;
}

const TELECOM_LOGO_PATH: Record<ProviderKey, string> = { bell: TELECOM_LOGO_ASSETS.bell ?? "", rogers: TELECOM_LOGO_ASSETS.rogers ?? "" };
