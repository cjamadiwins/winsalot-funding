// Telecom order submission (pure): form validation, the order snapshot taken
// from the frozen quotation, tracking statuses, duplicate keys and the
// customer / partner email bodies.
//
// An ORDER is the customer's request to proceed, entered by a Winsalot agent
// after the quotation was accepted. It is NOT carrier approval and NOT an
// installation confirmation, and it is deliberately separate from the
// commission records: nothing in this module (or the order workflow) creates,
// confirms or changes a commission sale. Commission eligibility keeps
// following the existing referral milestones.
import { normalizePhoneNumber } from "@/lib/dnc-types";
import type { ProviderKey } from "./catalogue";
import { brandLinesHtml, ROGERS_XFINITY_LOGO_ASSET, ROGERS_XFINITY_NAME, TELECOM_BRAND_LINES, TELECOM_LOGO_ASSETS, TELECOM_NOT_DEALER_NOTICE } from "./config";
import type { QuoteDocProvider, QuoteDocument } from "./quote-document";

// ----------------------------------------------------------- statuses
export const ORDER_STATUSES = ["order_submitted", "pending_contract", "contract_signed", "installation_scheduled", "service_activated", "order_cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  order_submitted: "Order Submitted",
  pending_contract: "Pending Contract",
  contract_signed: "Contract Signed",
  installation_scheduled: "Installation Scheduled",
  service_activated: "Service Activated",
  order_cancelled: "Order Cancelled",
};

export const ORDER_STATUS_STYLE: Record<OrderStatus, string> = {
  order_submitted: "bg-blue-50 text-blue-800",
  pending_contract: "bg-amber-50 text-amber-900",
  contract_signed: "bg-indigo-100 text-indigo-900",
  installation_scheduled: "bg-purple-100 text-purple-900",
  service_activated: "bg-green-100 text-green-800",
  order_cancelled: "bg-red-50 text-red-800",
};

// Forward-only. Installation is skipped for services that need none, so a
// signed contract may go straight to activation. An order can be cancelled at
// any point before it is activated; activated and cancelled are final.
const NEXT: Record<OrderStatus, OrderStatus[]> = {
  order_submitted: ["pending_contract", "order_cancelled"],
  pending_contract: ["contract_signed", "order_cancelled"],
  contract_signed: ["installation_scheduled", "service_activated", "order_cancelled"],
  installation_scheduled: ["service_activated", "order_cancelled"],
  service_activated: [],
  order_cancelled: [],
};

export function allowedOrderStatuses(from: OrderStatus): OrderStatus[] {
  return NEXT[from];
}
export function canOrderTransition(from: OrderStatus, to: OrderStatus): boolean {
  return NEXT[from].includes(to);
}
export function isFinalOrderStatus(s: OrderStatus): boolean {
  return NEXT[s].length === 0;
}
export function isOrderStatus(v: string): v is OrderStatus {
  return (ORDER_STATUSES as readonly string[]).includes(v);
}

// ------------------------------------------------------------- the form
export type OrderFormInput = {
  ownerName: string;
  legalBusinessName: string;
  customerEmail: string;
  contactNumber: string;
  serviceAddress: string;
  businessAddressSame: boolean;
  businessAddress: string;
  unitOrFloor: string;
  siteContactName: string;
  siteContactNumber: string;
  province: string;
  postalCode: string;
  provider: ProviderKey;
  // Which of the quotation's options for this provider the customer chose (1-based).
  optionIndex: number;
  notes: string;
  consentGiven: boolean;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const POSTAL_RE = /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d$/i;
const PROVINCES = ["ON", "AB", "BC", "SK", "MB", "QC"];

export function normalizePostalCode(v: string): string {
  const c = v.replace(/[\s-]/g, "").toUpperCase();
  return c.length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : v.trim().toUpperCase();
}

// Trims and bounds every free-text field; the server never trusts the browser.
export function cleanOrderForm(raw: Partial<Record<keyof OrderFormInput, unknown>>): OrderFormInput {
  const s = (k: keyof OrderFormInput, max = 200) => (typeof raw[k] === "string" ? (raw[k] as string).trim().slice(0, max) : "");
  const same = raw.businessAddressSame === true;
  const serviceAddress = s("serviceAddress", 300);
  return {
    ownerName: s("ownerName"), legalBusinessName: s("legalBusinessName"), customerEmail: s("customerEmail"), contactNumber: s("contactNumber", 40),
    serviceAddress, businessAddressSame: same, businessAddress: same ? serviceAddress : s("businessAddress", 300),
    unitOrFloor: s("unitOrFloor", 40), siteContactName: s("siteContactName"), siteContactNumber: s("siteContactNumber", 40),
    province: s("province", 2).toUpperCase(), postalCode: normalizePostalCode(s("postalCode", 12)),
    provider: raw.provider === "rogers" ? "rogers" : raw.provider === "telus" ? "telus" : "bell",
    optionIndex: Number.isInteger(raw.optionIndex) && (raw.optionIndex as number) > 0 ? (raw.optionIndex as number) : 1,
    notes: s("notes", 1000), consentGiven: raw.consentGiven === true,
  };
}

// `residential` comes from the frozen quotation (never from the browser): a residential order has no
// business, so the business name and business address are not required.
export function validateOrderForm(f: OrderFormInput, residential = false): string[] {
  const errs: string[] = [];
  if (!f.ownerName) errs.push("Owner's full name is required.");
  if (!residential && !f.legalBusinessName) errs.push("Legal business name is required.");
  if (!EMAIL_RE.test(f.customerEmail)) errs.push("A valid customer email address is required.");
  const phone = normalizePhoneNumber(f.contactNumber);
  if (!phone || phone.length !== 10) errs.push("A valid 10-digit contact number is required.");
  if (!f.serviceAddress) errs.push("Service address is required.");
  if (!residential && !f.businessAddressSame && !f.businessAddress) errs.push("Business address is required (or tick \"Business address is the same as service address\").");
  if (!f.siteContactName) errs.push("Site contact name is required.");
  const sitePhone = normalizePhoneNumber(f.siteContactNumber);
  if (!sitePhone || sitePhone.length !== 10) errs.push("A valid 10-digit site contact number is required.");
  if (!PROVINCES.includes(f.province)) errs.push("Choose a province.");
  if (!POSTAL_RE.test(f.postalCode)) errs.push("Enter a valid Canadian postal code (for example M5V 2T6).");
  if (!f.consentGiven) errs.push("Confirm that the customer agreed to place this order and to have their details shared with Sarsh Solutions.");
  return errs;
}

// ------------------------------------------------ snapshot from the quote
export type OrderSnapshot = {
  quoteRef: string;
  optionLabel: string;
  lines: { label: string; qty: number; total: string }[];
  discounts: { label: string; amount: string }[];
  subtotal: string; // monthly price before tax
  taxes: { name: string; amount: string }[];
  monthlyTotal: string; // after tax
  term: string;
  // Promotional bill credits exactly as quoted (never deducted from the monthly price).
  credits: string[];
  oneTime: { total: string } | null;
  // Human summary of the selected service and plan.
  serviceSummary: string;
  // Rogers Xfinity Residential Internet (absent = a business order, as before).
  residential?: boolean;
};

export function providerOptions(doc: QuoteDocument, provider: ProviderKey): QuoteDocProvider[] {
  return doc.providers.filter((p) => p.provider === provider);
}

// Everything customer-facing is read from the FROZEN quotation document, so
// prices, taxes and credits on an order can never differ from what the
// customer was quoted - nothing numeric comes from the browser.
export function snapshotFromQuote(doc: QuoteDocument, provider: ProviderKey, optionIndex: number): OrderSnapshot | null {
  const opts = providerOptions(doc, provider);
  const opt = opts[optionIndex - 1];
  if (!opt || opt.errors.length) return null;
  const credits = [
    ...(opt.promotions ?? []).map((n) => n.detail),
    ...(opt.billCredits ?? []).map((c) => c.text),
    ...opt.internetRows.filter((r) => r.label === "Promotional credit" && r.value && !["None", "To be confirmed"].includes(r.value) && !(opt.promotions ?? []).length).map((r) => r.value),
  ];
  return {
    quoteRef: doc.ref,
    optionLabel: opt.optionLabel ?? opt.providerName,
    lines: opt.lines, discounts: opt.discounts, subtotal: opt.subtotal, taxes: opt.taxes, monthlyTotal: opt.monthlyTotal, term: opt.term,
    credits: [...new Set(credits)],
    oneTime: opt.oneTime ? { total: opt.oneTime.total } : null,
    ...(opt.brand === "xfinity" ? { residential: true } : {}),
    serviceSummary: (opt.residentialNotice ? `${ROGERS_XFINITY_NAME}: ` : "") + (opt.lines.map((l) => (l.qty > 1 ? `${l.label} x ${l.qty}` : l.label)).join(" + ") || (opt.optionLabel ?? opt.providerName)),
  };
}

export function providerLabel(p: ProviderKey): string {
  return p === "bell" ? "Bell" : p === "telus" ? "TELUS" : "Rogers";
}

// Rogers Xfinity Residential Internet orders (residential address, AB/BC): the
// service name, and a customer name to use where there is no business.
export function serviceLabel(p: ProviderKey, residential?: boolean): string {
  return residential && p === "rogers" ? ROGERS_XFINITY_NAME : providerLabel(p);
}
const orderWho = (business: string, owner: string): string => business.trim() || owner;

// ------------------------------------------------------- duplicate keys
// One order per quotation + provider, and one live order per provider + site
// + chosen plan. A cancelled order releases its keys so it can be re-entered.
export function orderDedupeKeys(a: { provider: ProviderKey; quoteId: string; serviceAddress: string; postalCode: string; unitOrFloor: string; serviceSummary: string }): string[] {
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");
  return [
    `${a.provider}|quote|${a.quoteId}`,
    `${a.provider}|site|${norm(a.serviceAddress)}|${norm(a.postalCode)}|${norm(a.unitOrFloor)}|${norm(a.serviceSummary)}`,
  ];
}

// ------------------------------------------------- customer confirmation
export const ORDER_ACK_DISCLAIMER =
  "This email acknowledges that your order has been entered into our system. It is not final approval from Bell or Rogers and it is not an installation confirmation. Availability, eligibility and the installation date are confirmed by the provider.";

export type OrderEmailData = {
  ref: string;
  provider: ProviderKey;
  customerName: string;
  legalBusinessName: string;
  serviceSummary: string;
  serviceAddress: string;
  residential?: boolean;
};

export function orderConfirmationSubject(provider: ProviderKey, residential = false): string {
  return residential && provider === "rogers" ? `Thank You for Your Order – ${ROGERS_XFINITY_NAME}` : `Thank You for Your Order – ${providerLabel(provider)} Business Services`;
}

const SIGN_OFF = ["Best regards,", ...TELECOM_BRAND_LINES];

export function buildOrderConfirmationText(d: OrderEmailData, opts: { unsubscribeUrl?: string } = {}): { subject: string; body: string } {
  const body = [
    `Dear ${d.customerName},`,
    "",
    d.residential ? "Thank you for choosing Winsalot Corp. to assist with your internet and TV needs." : "Thank you for choosing Winsalot Corp. to assist with your business telecommunications needs.",
    "",
    "We are pleased to confirm that your order has been successfully entered into our system.",
    "",
    "Order Summary",
    d.residential ? `- Customer Name: ${orderWho(d.legalBusinessName, d.customerName)}` : `- Business Name: ${d.legalBusinessName}`,
    `- Order Reference: ${d.ref}`,
    `- Service Provider: ${serviceLabel(d.provider, d.residential)}`,
    `- Selected Service: ${d.serviceSummary}`,
    `- Service Address: ${d.serviceAddress}`,
    "",
    "What Happens Next?",
    "Our telecommunications sales partner, Sarsh Solutions, will contact you via email with your service agreement for review and electronic signature.",
    "",
    "For services requiring installation, the estimated installation timeline is 7–10 business days, subject to service availability and confirmation.",
    "",
    "Please monitor your inbox and junk mail folder for further communication regarding your order.",
    "",
    ORDER_ACK_DISCLAIMER,
    "",
    "Thank you for your business. We look forward to helping you stay connected.",
    "",
    ...SIGN_OFF,
    "",
    TELECOM_NOT_DEALER_NOTICE,
    ...(opts.unsubscribeUrl ? ["", `To stop receiving emails from us, unsubscribe: ${opts.unsubscribeUrl}`] : []),
  ].join("\n");
  return { subject: orderConfirmationSubject(d.provider, d.residential), body };
}

const esc = (v: string): string => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ACCENT: Record<ProviderKey, string> = { bell: "#00549A", rogers: "#DA291C", telus: "#4B286D", telusmobility: "#4B286D" };

// Same branded layout as the quotation email: Winsalot header, the provider's
// own logo (absolute URL under siteUrl) and accent, brand lines, dealer notice.
export function buildOrderConfirmationHtml(d: OrderEmailData, opts: { siteUrl: string; unsubscribeUrl?: string }): string {
  const site = opts.siteUrl.replace(/\/$/, "");
  const logo = d.residential && d.provider === "rogers" ? ROGERS_XFINITY_LOGO_ASSET : TELECOM_LOGO_ASSETS[d.provider];
  const row = (k: string, v: string) => `<tr><td style="padding:3px 0;color:#475569;width:150px;vertical-align:top">${esc(k)}</td><td style="padding:3px 0"><strong>${esc(v)}</strong></td></tr>`;
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1e293b">
<div style="border-bottom:3px solid #1e3a8a;padding-bottom:8px;margin-bottom:12px"><strong style="font-size:18px;color:#1e3a8a">${esc(TELECOM_BRAND_LINES[0])}</strong><div style="font-size:13px;color:#475569;margin-top:2px">${esc(TELECOM_BRAND_LINES[1])}</div></div>
<p>Dear ${esc(d.customerName)},</p>
<p>${d.residential ? "Thank you for choosing Winsalot Corp. to assist with your internet and TV needs." : "Thank you for choosing Winsalot Corp. to assist with your business telecommunications needs."}</p>
<p>We are pleased to confirm that your order has been successfully entered into our system.</p>
<div style="border:1px solid #e2e8f0;border-top:4px solid ${ACCENT[d.provider]};border-radius:8px;padding:14px;margin:12px 0">
${logo ? `<img src="${site}${logo}" alt="${esc(d.residential ? serviceLabel(d.provider, true) : `${providerLabel(d.provider)} Business`)}" height="${d.residential ? 64 : 32}" style="height:${d.residential ? 64 : 32}px;width:auto;display:block;margin-bottom:8px">` : ""}
<div style="font-size:15px;font-weight:bold;margin-bottom:6px">Order Summary</div>
<table style="width:100%;font-size:14px;border-collapse:collapse">${d.residential ? row("Customer Name", orderWho(d.legalBusinessName, d.customerName)) : row("Business Name", d.legalBusinessName)}${row("Order Reference", d.ref)}${row("Service Provider", serviceLabel(d.provider, d.residential))}${row("Selected Service", d.serviceSummary)}${row("Service Address", d.serviceAddress)}</table>
</div>
<div style="font-size:15px;font-weight:bold;margin-top:14px">What Happens Next?</div>
<p>Our telecommunications sales partner, Sarsh Solutions, will contact you via email with your service agreement for review and electronic signature.</p>
<p>For services requiring installation, the estimated installation timeline is 7–10 business days, subject to service availability and confirmation.</p>
<p>Please monitor your inbox and junk mail folder for further communication regarding your order.</p>
<p style="font-size:13px;background:#f1f5f9;padding:8px;border-radius:6px"><strong>${esc(ORDER_ACK_DISCLAIMER)}</strong></p>
<p>Thank you for your business. We look forward to helping you stay connected.</p>
<p>Best regards,<br>${brandLinesHtml(TELECOM_BRAND_LINES, esc)}</p>
<p style="font-size:11px;color:#94a3b8">${esc(TELECOM_NOT_DEALER_NOTICE)}</p>
${opts.unsubscribeUrl ? `<p style="font-size:11px;color:#94a3b8"><a href="${esc(opts.unsubscribeUrl)}" style="color:#94a3b8">Unsubscribe</a> from emails from us.</p>` : ""}
</div>`;
}

// -------------------------------------------------------- partner email
export type OrderDetails = Omit<OrderFormInput, "consentGiven" | "optionIndex"> & { consentRecordedAt: string };

// Order details for Sarsh Solutions (plain text + branded HTML). Order and
// customer data only: never commission rates, earnings or any financial
// dashboard data.
export type PartnerEmailInput = {
  partnerName: string; ref: string; details: OrderDetails; snapshot: OrderSnapshot; submittedAt: string; submittedBy: string; isTest?: boolean;
};

export function partnerEmailSubject(provider: ProviderKey, businessName: string, ref: string, isTest = false, residential = false): string {
  return `${isTest ? "[TEST] " : ""}New ${serviceLabel(provider, residential)}${residential && provider === "rogers" ? "" : " Business"} Order – ${businessName} – ${ref}`;
}

const PROCESS_REQUEST = "Please process this order and send the service agreement directly to the customer for review and electronic signature.";

function partnerFields(a: PartnerEmailInput): [string, string][] {
  const d = a.details;
  const s = a.snapshot;
  return [
    ["Order reference", a.ref],
    ["Submitted", `${a.submittedAt.slice(0, 10)} by ${a.submittedBy}`],
    ["Service provider", serviceLabel(d.provider, s.residential)],
    ...(s.residential ? [["Service address type", "Residential"] as [string, string]] : []),
    ["Owner's full name", d.ownerName],
    ...(s.residential ? [] : [["Legal business name", d.legalBusinessName] as [string, string]]),
    ["Customer email", d.customerEmail],
    ["Contact number", d.contactNumber],
    ["Service address", d.serviceAddress],
    ["Unit / floor", d.unitOrFloor || "Not applicable"],
    ...(s.residential ? [] : [["Business address", d.businessAddressSame ? "Same as service address" : d.businessAddress] as [string, string]]),
    ["Province / postal code", `${d.province} ${d.postalCode}`],
    ["Site contact", `${d.siteContactName} (${d.siteContactNumber})`],
    ["Selected service and plan", s.serviceSummary],
    ["Monthly price (before tax)", s.subtotal],
    ...s.taxes.map((t): [string, string] => [t.name, t.amount]),
    ["Monthly total (after tax)", s.monthlyTotal],
    ["Contract term", s.term || "No fixed term / not applicable"],
    ["Promotional bill credits", s.credits.length ? s.credits.join("; ") : "None"],
    ["Quotation", `${s.quoteRef} (PDF attached)`],
    ["Additional notes", d.notes || "None"],
  ];
}

export function buildOrderPartnerEmailText(a: PartnerEmailInput): { subject: string; body: string } {
  const d = a.details;
  const fields = partnerFields(a);
  const body = [
    `Hello ${a.partnerName},`,
    "",
    ...(a.isTest ? ["*** TEST ORDER - for internal testing only. Please do not process. ***", ""] : []),
    `A new ${a.snapshot.residential ? serviceLabel(d.provider, true) : `${providerLabel(d.provider)} Business`} order has been submitted through Winsalot Corp.'s Telecom CRM. The customer agreed to place this order and to have their details shared with you (consent recorded ${d.consentRecordedAt}).`,
    "",
    PROCESS_REQUEST,
    "",
    "ORDER DETAILS",
    ...fields.map(([k, v]) => `${k}: ${v}`),
    "",
    "The quotation is subject to service availability, eligibility and final provider approval. Please reply with the order status so we can keep our records current.",
    "",
    "Thank you,",
    "Winsalot Corp.",
    ...TELECOM_BRAND_LINES.slice(1),
  ].join("\n");
  return { subject: partnerEmailSubject(d.provider, orderWho(d.legalBusinessName, d.ownerName), a.ref, a.isTest, a.snapshot.residential), body };
}

export function buildOrderPartnerEmailHtml(a: PartnerEmailInput, opts: { siteUrl: string }): string {
  const d = a.details;
  const site = opts.siteUrl.replace(/\/$/, "");
  const logo = a.snapshot.residential && d.provider === "rogers" ? ROGERS_XFINITY_LOGO_ASSET : TELECOM_LOGO_ASSETS[d.provider];
  const rows = partnerFields(a).map(([k, v]) => `<tr><td style="padding:4px 8px 4px 0;color:#475569;width:190px;vertical-align:top;border-bottom:1px solid #f1f5f9">${esc(k)}</td><td style="padding:4px 0;border-bottom:1px solid #f1f5f9"><strong>${esc(v)}</strong></td></tr>`).join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#1e293b">
<div style="border-bottom:3px solid #1e3a8a;padding-bottom:8px;margin-bottom:12px"><strong style="font-size:18px;color:#1e3a8a">${esc(TELECOM_BRAND_LINES[0])}</strong><div style="font-size:13px;color:#475569;margin-top:2px">${esc(TELECOM_BRAND_LINES[1])}</div></div>
${a.isTest ? `<p style="background:#fef3c7;border:1px solid #f59e0b;padding:8px;border-radius:6px"><strong>TEST ORDER - for internal testing only. Please do not process.</strong></p>` : ""}
<p>Hello ${esc(a.partnerName)},</p>
<p>A new ${esc(a.snapshot.residential ? serviceLabel(d.provider, true) : `${providerLabel(d.provider)} Business`)} order has been submitted through Winsalot Corp.'s Telecom CRM. The customer agreed to place this order and to have their details shared with you.</p>
<p style="background:#f1f5f9;padding:10px;border-radius:6px"><strong>${esc(PROCESS_REQUEST)}</strong></p>
<div style="border:1px solid #e2e8f0;border-top:4px solid ${ACCENT[d.provider]};border-radius:8px;padding:14px;margin:12px 0">
${logo ? `<img src="${site}${logo}" alt="${esc(a.snapshot.residential ? serviceLabel(d.provider, true) : `${providerLabel(d.provider)} Business`)}" height="${a.snapshot.residential ? 64 : 32}" style="height:${a.snapshot.residential ? 64 : 32}px;width:auto;display:block;margin-bottom:8px">` : ""}
<div style="font-size:15px;font-weight:bold;margin-bottom:6px">Order details</div>
<table style="width:100%;font-size:14px;border-collapse:collapse">${rows}</table>
</div>
<p style="font-size:13px">The quotation is subject to service availability, eligibility and final provider approval. Please reply with the order status so we can keep our records current.</p>
<p>Thank you,<br>Winsalot Corp.</p>
<p style="font-size:12px;color:#475569">${brandLinesHtml(TELECOM_BRAND_LINES.slice(1), esc)}</p>
</div>`;
}

// ----------------------------------------------- administrator notification
export function adminNoticeSubject(provider: ProviderKey, businessName: string, ref: string, isTest = false, residential = false): string {
  return `${isTest ? "[TEST] " : ""}New ${serviceLabel(provider, residential)} order submitted – ${businessName} – ${ref}`;
}

// Internal email to the Winsalot administrators. Order facts and the delivery
// state of the other two notifications; never commission data.
export function buildAdminNoticeText(a: {
  ref: string; provider: ProviderKey; details: OrderDetails; snapshot: OrderSnapshot; submittedBy: string; submittedAt: string; link: string; isTest: boolean;
  customerEmailState: string; partnerEmailState: string;
}): { subject: string; body: string } {
  const d = a.details;
  const body = [
    ...(a.isTest ? ["*** TEST ORDER - nothing was sent to Sarsh Solutions. ***", ""] : []),
    `A ${a.snapshot.residential ? serviceLabel(a.provider, true) : `${providerLabel(a.provider)} Business`} order was submitted.`,
    "",
    `Order reference: ${a.ref}`,
    ...(a.snapshot.residential ? ["Service address type: Residential"] : [`Business: ${d.legalBusinessName}`]),
    `Customer: ${d.ownerName} (${d.customerEmail}, ${d.contactNumber})`,
    `Service: ${a.snapshot.serviceSummary}`,
    `Monthly total (after tax): ${a.snapshot.monthlyTotal}`,
    `Submitted: ${a.submittedAt.slice(0, 10)} by ${a.submittedBy}`,
    "",
    `Customer acknowledgement email: ${a.customerEmailState}`,
    `Order email to Sarsh Solutions: ${a.partnerEmailState}`,
    "",
    `Open the order: ${a.link}`,
  ].join("\n");
  return { subject: adminNoticeSubject(a.provider, orderWho(d.legalBusinessName, d.ownerName), a.ref, a.isTest, a.snapshot.residential), body };
}

// A notification email may be sent again when it never went out or the
// provider reports it failed or bounced.
export function canResendEmail(label: string): boolean {
  return label === "Not sent" || label === "Failed" || label === "Bounced";
}

// Email delivery state shown next to an order, derived from the existing email log.
export function emailDeliveryLabel(e: { status?: string | null; delivered_at?: string | null; opened_at?: string | null } | null | undefined): string {
  if (!e) return "Not sent";
  if (e.opened_at || e.status === "opened" || e.status === "clicked") return "Opened";
  if (e.delivered_at || e.status === "delivered") return "Delivered";
  if (e.status === "bounced" || e.status === "complained") return "Bounced";
  if (e.status === "failed") return "Failed";
  return "Sent";
}
