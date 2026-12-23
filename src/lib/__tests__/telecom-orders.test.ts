import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "../telecom/catalogue";
import { DEFAULT_PROMOTIONS } from "../telecom/promotions";
import { buildQuoteDocument, type QuoteDocument } from "../telecom/quote-document";
import type { ProviderSelection, QuoteMode } from "../telecom/quote-engine";
import {
  allowedOrderStatuses, buildOrderConfirmationHtml, buildOrderConfirmationText, buildOrderPartnerEmailText, canOrderTransition, cleanOrderForm, emailDeliveryLabel,
  isFinalOrderStatus, normalizePostalCode, ORDER_STATUSES, ORDER_STATUS_LABELS, orderConfirmationSubject, orderDedupeKeys, snapshotFromQuote, validateOrderForm,
  type OrderFormInput,
} from "../telecom/order";

const ASOF = "2026-12-17";
const cust = { businessName: "Test Bakery Ltd.", contactName: "Pat Tester", email: "pat@test-bakery.invalid", phone: "416-555-0100", serviceAddress: "1 Test St", city: "Toronto" };
const doc = (mode: QuoteMode, selections: { bell?: ProviderSelection; rogers?: ProviderSelection }): QuoteDocument =>
  buildQuoteDocument({ ref: "WQ-2026-000001", issuedOn: ASOF, validityDays: 30, customer: cust, input: { province: "ON", mode, selections, asOf: ASOF }, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS });
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

export const goodForm: Partial<Record<keyof OrderFormInput, unknown>> = {
  ownerName: "Pat Tester", legalBusinessName: "Test Bakery Ltd.", customerEmail: "pat@test-bakery.invalid", contactNumber: "416-555-0100",
  serviceAddress: "1 Test St", businessAddressSame: true, unitOrFloor: "Unit 4", siteContactName: "Sam Site", siteContactNumber: "(416) 555-0111",
  province: "ON", postalCode: "m5v2t6", provider: "bell", optionIndex: 1, notes: "Back door access", consentGiven: true,
};

describe("order statuses", () => {
  it("has exactly the six tracking statuses with the required labels", () => {
    expect(ORDER_STATUSES.map((s) => ORDER_STATUS_LABELS[s])).toEqual([
      "Order Submitted", "Pending Contract", "Contract Signed", "Installation Scheduled", "Service Activated", "Order Cancelled",
    ]);
  });
  it("moves forward only; installation may be skipped; cancel until activated; activated/cancelled are final", () => {
    expect(canOrderTransition("order_submitted", "pending_contract")).toBe(true);
    expect(canOrderTransition("order_submitted", "service_activated")).toBe(false);
    expect(canOrderTransition("contract_signed", "service_activated")).toBe(true);
    expect(canOrderTransition("installation_scheduled", "contract_signed")).toBe(false);
    for (const s of ["order_submitted", "pending_contract", "contract_signed", "installation_scheduled"] as const) expect(allowedOrderStatuses(s)).toContain("order_cancelled");
    expect(isFinalOrderStatus("service_activated")).toBe(true);
    expect(isFinalOrderStatus("order_cancelled")).toBe(true);
    expect(allowedOrderStatuses("service_activated")).toEqual([]);
  });
});

describe("order form", () => {
  it("accepts a complete form and normalises the postal code", () => {
    const f = cleanOrderForm(goodForm);
    expect(validateOrderForm(f)).toEqual([]);
    expect(f.postalCode).toBe("M5V 2T6");
    expect(normalizePostalCode("m5v-2t6")).toBe("M5V 2T6");
  });
  it("requires every mandatory field", () => {
    for (const [key, msg] of [
      ["ownerName", /Owner/], ["legalBusinessName", /Legal business/], ["customerEmail", /email/], ["contactNumber", /contact number/], ["serviceAddress", /Service address/],
      ["siteContactName", /Site contact name/], ["siteContactNumber", /site contact number/], ["province", /province/i], ["postalCode", /postal/i], ["consentGiven", /agreed/],
    ] as const) {
      const errs = validateOrderForm(cleanOrderForm({ ...goodForm, [key]: key === "consentGiven" ? false : "" }));
      expect(errs.join(" "), key).toMatch(msg);
    }
  });
  it("unit/floor and notes are optional; a separate business address is required unless 'same'", () => {
    expect(validateOrderForm(cleanOrderForm({ ...goodForm, unitOrFloor: "", notes: "" }))).toEqual([]);
    expect(validateOrderForm(cleanOrderForm({ ...goodForm, businessAddressSame: false, businessAddress: "" })).join(" ")).toMatch(/Business address/);
    const same = cleanOrderForm({ ...goodForm, businessAddressSame: true, businessAddress: "ignored" });
    expect(same.businessAddress).toBe(same.serviceAddress);
    expect(validateOrderForm(cleanOrderForm({ ...goodForm, businessAddressSame: false, businessAddress: "9 Head Office Rd" }))).toEqual([]);
  });
  it("bounds free text so the browser cannot send oversized fields", () => {
    expect(cleanOrderForm({ ...goodForm, notes: "x".repeat(5000) }).notes).toHaveLength(1000);
  });
});

describe("snapshot from the frozen quotation (prices are never taken from the form)", () => {
  it("Rogers Mobility: before-tax price, HST, after-tax total, no term", () => {
    const d = doc("rogers", { rogers: { mobileLines: [{ planId: "rogers-mobile-55", qty: 1 }] } });
    const s = snapshotFromQuote(d, "rogers", 1)!;
    expect([s.subtotal, s.taxes[0].amount, s.monthlyTotal, s.term]).toEqual(["$55.00", "$7.15", "$62.15", ""]);
    expect(s.serviceSummary).toContain("Rogers Mobility Unlimited");
  });
  it("Bell landline carries the CA$150 one-time credit without touching the monthly price", () => {
    const s = snapshotFromQuote(doc("bell", { bell: { landlineQty: 1 } }), "bell", 1)!;
    expect(s.subtotal).toBe("$28.71");
    expect(s.credits).toEqual(["CA$150.00 one-time bill credit applied to your second invoice"]);
  });
  it("internet option carries the promotional credit once", () => {
    const s = snapshotFromQuote(doc("bell", { bell: { internetId: "bell-on-1000" } }), "bell", 1)!;
    expect(s.credits).toEqual(["CA$350.00 one-time bill credit applied to your second invoice"]);
    const r = snapshotFromQuote(doc("rogers", { rogers: { internetId: "rogers-1500-fttb" } }), "rogers", 1)!;
    expect(r.credits).toEqual(["CA$600.00 one-time bill credit applied to your bill"]);
  });
  it("picks the chosen option among alternatives, and rejects an unknown one", () => {
    const d = doc("bell", { bell: { internetIds: ["bell-on-50", "bell-on-100"], layout: "separate" } });
    expect(snapshotFromQuote(d, "bell", 2)!.subtotal).toBe("$64.95");
    expect(snapshotFromQuote(d, "bell", 3)).toBeNull();
    expect(snapshotFromQuote(d, "rogers", 1)).toBeNull();
  });
});

describe("duplicate keys", () => {
  const base = { provider: "bell" as const, quoteId: "q1", serviceAddress: "1 Test St.", postalCode: "M5V 2T6", unitOrFloor: "Unit 4", serviceSummary: "Bell Business Internet 1 Gbps" };
  it("are stable across formatting and differ by quotation, provider and plan", () => {
    expect(orderDedupeKeys(base)).toEqual(orderDedupeKeys({ ...base, serviceAddress: "1 test st", postalCode: "m5v2t6" }));
    expect(orderDedupeKeys(base)[0]).not.toBe(orderDedupeKeys({ ...base, quoteId: "q2" })[0]);
    expect(orderDedupeKeys(base)[1]).not.toBe(orderDedupeKeys({ ...base, serviceSummary: "Bell Business Landline" })[1]);
    expect(orderDedupeKeys(base)[0]).not.toBe(orderDedupeKeys({ ...base, provider: "rogers" })[0]);
  });
});

describe("customer confirmation email", () => {
  const data = { ref: "ORD-2026-000007", provider: "bell" as const, customerName: "Pat Tester", legalBusinessName: "Test Bakery Ltd.", serviceSummary: "Bell Business Internet 1 Gbps", serviceAddress: "1 Test St, Unit 4, ON M5V 2T6" };
  it("subject names the provider", () => {
    expect(orderConfirmationSubject("bell")).toBe("Thank You for Your Order – Bell Business Services");
    expect(orderConfirmationSubject("rogers")).toBe("Thank You for Your Order – Rogers Business Services");
  });
  it("text and HTML carry the approved copy, summary, sign-off and the acknowledgement-only disclaimer", () => {
    const t = buildOrderConfirmationText(data, { unsubscribeUrl: "https://x.test/unsubscribe/abc" }).body;
    const h = buildOrderConfirmationHtml(data, { siteUrl: "https://x.test/", unsubscribeUrl: "https://x.test/unsubscribe/abc" });
    for (const b of [t, h]) {
      for (const line of [
        "Dear Pat Tester,", "Thank you for choosing Winsalot Corp. to assist with your business telecommunications needs.",
        "We are pleased to confirm that your order has been successfully entered into our system.", "Order Summary",
        "Test Bakery Ltd.", "ORD-2026-000007", "Bell Business Internet 1 Gbps", "1 Test St, Unit 4, ON M5V 2T6", "What Happens Next?",
        "Our telecommunications sales partner, Sarsh Solutions, will contact you via email with your service agreement for review and electronic signature.",
        "the estimated installation timeline is 7–10 business days, subject to service availability and confirmation.",
        "Please monitor your inbox and junk mail folder for further communication regarding your order.",
        "Thank you for your business. We look forward to helping you stay connected.", "Best regards,", "On behalf of Sarsh Solutions", "Bell, Rogers and TELUS Sales Partner",
        "not final approval from Bell or Rogers", "not an installation confirmation", "/unsubscribe/abc",
      ]) expect(b).toContain(line);
      expect(b).not.toMatch(/commission/i);
      expect(b).not.toMatch(/is an authorized (reseller|dealer)/i);
    }
    expect(t).not.toContain("Prepared on behalf"); // old footer wording is gone
    expect(t.match(/Winsalot Corp\.\n/g)).toHaveLength(1);
    expect(h.match(/<br>Winsalot Corp\.<br>/g)).toHaveLength(1);
  });
  it("shows the Bell or Rogers logo and accent for the right provider", () => {
    const bell = buildOrderConfirmationHtml(data, { siteUrl: "https://x.test" });
    const rogers = buildOrderConfirmationHtml({ ...data, provider: "rogers" }, { siteUrl: "https://x.test" });
    expect(bell).toContain("https://x.test/telecom-logos/bell-logo.jpg");
    expect(bell).not.toContain("rogers-logo");
    expect(bell).toContain("#00549A");
    expect(rogers).toContain("https://x.test/telecom-logos/rogers-logo.jpg");
    expect(rogers).not.toContain("bell-logo");
    expect(rogers).toContain("#DA291C");
  });
  it("delivery label follows the existing email log", () => {
    expect(emailDeliveryLabel(null)).toBe("Not sent");
    expect(emailDeliveryLabel({ status: "sent" })).toBe("Sent");
    expect(emailDeliveryLabel({ status: "delivered" })).toBe("Delivered");
    expect(emailDeliveryLabel({ delivered_at: "x", opened_at: "y" })).toBe("Opened");
    expect(emailDeliveryLabel({ status: "bounced" })).toBe("Bounced");
  });
});

describe("partner email", () => {
  it("has order and customer data but never commission or earnings", () => {
    const f = cleanOrderForm(goodForm);
    const snap = snapshotFromQuote(doc("bell", { bell: { landlineQty: 1 } }), "bell", 1)!;
    const { consentGiven: _c, optionIndex: _o, ...rest } = f; void _c; void _o;
    const { subject, body } = buildOrderPartnerEmailText({ partnerName: "Mr. Singh", ref: "ORD-1", details: { ...rest, consentRecordedAt: "2026-12-17T10:00:00Z" }, snapshot: snap, submittedAt: "2026-12-17T10:00:00Z", submittedBy: "Agent A" });
    expect(subject).toBe("New Bell Business Order – Test Bakery Ltd. – ORD-1");
    for (const x of ["Pat Tester", "Test Bakery Ltd.", "M5V 2T6", "Sam Site", "$28.71", "CA$150.00 one-time bill credit", "Back door access", "Unit / floor: Unit 4", "send the service agreement directly to the customer"]) expect(body).toContain(x);
    expect(body).not.toMatch(/commission|earning|payout/i);
  });
});

describe("order UI wiring", () => {
  it("the order page shows the Sarsh Solutions status, three tracked notifications and resend buttons", () => {
    const p = read("src/app/telecom/orders/[id]/page.tsx");
    for (const t of ["Sent to Sarsh Solutions", "Test order - not sent to Sarsh Solutions", "1. Customer acknowledgement", "2. Sarsh Solutions (Mr. Singh)", "3. Winsalot administrator", "resendPartnerEmailAction", "resendAdminNoticeAction"]) expect(p, t).toContain(t);
  });
  it("Submit Order is on the customer profile, the accepted quote and the sales pipeline", () => {
    expect(read("src/components/telecom/PrepareQuoteButton.tsx")).toMatch(/SubmitOrderButton href=\{`\/telecom\/orders\/new\?lead=/);
    expect(read("src/app/telecom/quotes/page.tsx")).toMatch(/status === "accepted" && <div className="mb-2"><SubmitOrderButton/);
    expect(read("src/app/telecom/sales/page.tsx")).toMatch(/SubmitOrderButton href=/);
    expect(read("src/components/telecom/SubmitOrderButton.tsx")).toMatch(/Submit Order/);
  });
  it("the form has a review step before submit, the same-address checkbox and every required field", () => {
    const f = read("src/components/telecom/OrderForm.tsx");
    for (const label of ["Owner's full name", "Legal business name", "Customer email address", "Contact number", "Service address", "Unit or floor number (if applicable)", "Site contact name", "Site contact number", "Province", "Postal code", "Service provider", "Selected service and plan", "Additional order notes", "Business address is the same as service address", "Review your order", "Confirm and submit order", "Test order (admin only)"]) expect(f).toContain(label);
  });
  it("order actions authorise first; forwarding and status changes are admin-only", () => {
    const a = read("src/app/telecom/order-actions.ts");
    expect(a).toMatch(/resendPartnerEmailAction[\s\S]*actor\(false\)/); // owner or admin, only for a failed/never-sent email
    expect(a).toMatch(/submitOrderAction[\s\S]*partnerSender[\s\S]*adminSender/);
    expect(a).toMatch(/updateOrderStatusAction[\s\S]*actor\(true\)/);
    expect(a).toMatch(/submitOrderAction[\s\S]*actor\(false\)/);
  });
  it("orders never touch commission tables or the commission modules", () => {
    for (const f of ["src/lib/telecom/order.ts", "src/lib/telecom/order-workflow.ts", "src/lib/telecom/order-store.ts", "src/app/telecom/order-actions.ts", "supabase/migrations/20261217010000_telecom_orders.sql"]) {
      const src = read(f);
      expect(src, f).not.toMatch(/telecom_commission|partner-commission|confirmCommissionSale|commission\.ts/);
    }
  });
});
