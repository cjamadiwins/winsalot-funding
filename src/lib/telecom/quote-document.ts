// Pure model of a customer quotation document. The PDF renderer and the email
// body are both generated from this, so what the customer reads in the email
// and in the PDF can never disagree. Prices always come from the quote engine
// run against the catalogue - never from client-supplied numbers.
import { formatCents, itemsFor, type Catalogue, type ProviderKey, type ProvinceCode } from "./catalogue";
import { buildQuote, type QuoteInput, type QuoteResult } from "./quote-engine";
import { TELECOM_NOT_DEALER_NOTICE, TELECOM_PROVIDERS } from "./config";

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
      notes: q.warnings,
      errors: q.errors,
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

// Plain-text email body. The existing email layer converts it to HTML.
export function buildQuoteEmailText(doc: QuoteDocument, senderName: string): { subject: string; body: string } {
  const names = doc.providers.map((p) => p.providerName).join(" and ");
  const lines = [
    `Hello ${doc.customer.contactName},`,
    "",
    `Thank you for speaking with us. Your business internet quotation (${doc.ref}) for ${names} is attached as a PDF.`,
    "",
    ...doc.providers.map((p) => `${p.providerName}: ${p.monthlyTotal} per month including tax (${p.term}).`),
    ...(doc.comparison ? ["", doc.comparison] : []),
    ...(doc.validUntil ? ["", `This quotation is valid until ${doc.validUntil}.`] : []),
    "",
    doc.disclaimer,
    "",
    "Reply to this email with any questions or to accept this quotation.",
    "",
    senderName,
    "Winsalot Corp.",
  ];
  return { subject: `Your business internet quotation ${doc.ref}`, body: lines.join("\n") };
}
