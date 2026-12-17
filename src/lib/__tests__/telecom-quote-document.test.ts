import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE, activateProvince, type Catalogue } from "../telecom/catalogue";
import { buildQuoteDocument, buildQuoteEmailText, canEmailQuote, type QuoteCustomer } from "../telecom/quote-document";
import { DEFAULT_FOLLOW_UP_DAYS, isFollowUpDue, nextFollowUpDate, shouldExpire } from "../telecom/follow-up";
import { parseQuoteBody } from "../telecom/quote-request";
import {
  buildPartnerEmailText, canRecordMilestone, commissionStatusForMilestone, currentMilestone, pipelineStageForMilestone,
  type SubmissionDraft,
} from "../telecom/submission";

const customer: QuoteCustomer = { businessName: "Sample Bakery", contactName: "Jo Lee", email: "jo@bakery.test", phone: "416-555-0100", serviceAddress: "1 Main St", city: "Toronto" };
const confirmed: Catalogue = {
  ...MOCK_CATALOGUE,
  taxRates: MOCK_CATALOGUE.taxRates.map((t) => ({ ...t, confirmed: true })),
  settings: { ...MOCK_CATALOGUE.settings, priceTaxTreatmentConfirmed: true },
};
const doc = (cat: Catalogue, extra = {}) =>
  buildQuoteDocument({
    ref: "WQ-2026-000001", issuedOn: "2026-12-16", validityDays: 30, customer, catalogue: cat,
    input: { province: "ON", mode: "compare", asOf: "2026-12-16", currentMonthlyBillCents: 12000, selections: { bell: { internetId: "bell-on-1000" }, rogers: { internetId: "rogers-1500-fttb" } }, ...extra },
  });

describe("quote document", () => {
  it("shows speed, monthly cost, term and credit for Bell, with a comparison", () => {
    const d = doc(confirmed);
    const bell = d.providers.find((p) => p.provider === "bell")!;
    expect(bell.internetRows.map((r) => r.value)).toEqual(["1 Gbps", "$69.95", "36 months"]);
    expect(bell.billCredits?.map((c) => c.text)).toEqual(["CA$350.00 one-time bill credit applied to your second invoice"]); // shown once, in the green credit box
    expect(d.providers).toHaveLength(2);
    expect(d.comparison).toMatch(/lower monthly total/);
    expect(d.validUntil).toBe("2027-01-15");
    expect(d.disclaimer).toMatch(/subject to service availability/);
    expect(d.dealerNotice).toMatch(/not presented as a directly authorized/);
  });
  it("is a preview (and not emailable) until taxes are confirmed", () => {
    // Taxes are confirmed for ON, AB and BC; an unconfirmed catalogue still previews only.
    const unconfirmedBc = { ...MOCK_CATALOGUE, taxRates: MOCK_CATALOGUE.taxRates.map((t) => (t.province === "BC" ? { ...t, confirmed: false } : t)) };
    const d = buildQuoteDocument({ ref: "X", issuedOn: "2026-12-16", validityDays: null, customer, catalogue: unconfirmedBc, input: { province: "BC", mode: "bell", asOf: "2026-12-16", selections: { bell: { internetId: "bell-abbc-1500" } } } });
    expect(d.isPreview).toBe(true);
    expect(canEmailQuote(d).ok).toBe(false);
  });
  it("is emailable when confirmed and complete; invalid customer blocks it", () => {
    expect(canEmailQuote(doc(confirmed))).toEqual({ ok: true, reasons: [] });
    const bad = buildQuoteDocument({ ref: "X", issuedOn: "2026-12-16", validityDays: null, customer: { ...customer, email: "nope" }, catalogue: confirmed, input: { province: "ON", mode: "bell", asOf: "2026-12-16", selections: { bell: { internetId: "bell-on-1000" } } } });
    expect(canEmailQuote(bad).ok).toBe(false);
  });
  it("8 Gbps shows the $350 month-2 credit and the 36-month term", () => {
    const d = buildQuoteDocument({ ref: "X", issuedOn: "2026-12-16", validityDays: null, customer, catalogue: confirmed, input: { province: "ON", mode: "bell", asOf: "2026-12-16", selections: { bell: { internetId: "bell-on-8000" } } } });
    expect(d.providers[0].internetRows.map((r) => r.value).slice(2)).toEqual(["36 months"]);
    expect(d.providers[0].billCredits?.map((c) => c.text)).toEqual(["CA$350.00 one-time bill credit applied to your second invoice"]);
  });
  it("Quebec quotes are blocked while on standby and use QC pricing once active", () => {
    const qcInput = { province: "QC" as const, mode: "bell" as const, asOf: "2026-12-16", selections: { bell: { internetId: "bell-qc-1000" } } };
    const args = { ref: "X", issuedOn: "2026-12-16", validityDays: null, customer };
    expect(buildQuoteDocument({ ...args, catalogue: confirmed, input: qcInput }).providers).toEqual([]);
    const open = activateProvince(confirmed, "QC");
    const d = buildQuoteDocument({ ...args, catalogue: open, input: qcInput });
    expect(d.providers[0].internetRows[1].value).toBe("$69.95");
  });
  it("email text mirrors the document and attaches nothing it cannot back", () => {
    const { subject, body } = buildQuoteEmailText(doc(confirmed), "Alex");
    expect(subject).toContain("WQ-2026-000001");
    expect(body).toContain("Hello Jo Lee");
    expect(body).toContain("valid until 2027-01-15");
    expect(body).toMatch(/subject to service availability/);
  });
});

describe("follow-ups and expiry", () => {
  it("schedules follow-ups after sending and stops when closed", () => {
    expect(DEFAULT_FOLLOW_UP_DAYS).toEqual([2, 5, 10]);
    expect(nextFollowUpDate({ status: "sent", sentOn: "2026-12-16", followUpsDone: 0 })).toBe("2026-12-18");
    expect(nextFollowUpDate({ status: "opened", sentOn: "2026-12-16", followUpsDone: 2 })).toBe("2026-12-26");
    expect(nextFollowUpDate({ status: "opened", sentOn: "2026-12-16", followUpsDone: 3 })).toBeNull();
    expect(nextFollowUpDate({ status: "accepted", sentOn: "2026-12-16", followUpsDone: 0 })).toBeNull();
    expect(isFollowUpDue({ status: "sent", sentOn: "2026-12-16", followUpsDone: 0, today: "2026-12-18" })).toBe(true);
    expect(isFollowUpDue({ status: "sent", sentOn: "2026-12-16", followUpsDone: 0, today: "2026-12-17" })).toBe(false);
  });
  it("expires open quotes only after validity", () => {
    expect(shouldExpire({ status: "delivered", validUntil: "2026-12-15", today: "2026-12-16" })).toBe(true);
    expect(shouldExpire({ status: "accepted", validUntil: "2026-12-15", today: "2026-12-16" })).toBe(false);
    expect(shouldExpire({ status: "sent", validUntil: null, today: "2026-12-16" })).toBe(false);
  });
});

describe("quote request parsing", () => {
  it("rejects unknown provinces/modes and bounds quantities", () => {
    expect(parseQuoteBody({ province: "NS", mode: "bell" }).ok).toBe(false);
    expect(parseQuoteBody({ province: "MB", mode: "rogers" }).ok).toBe(true);
    expect(parseQuoteBody({ province: "SK", mode: "rogers" }).ok).toBe(true);
    expect(parseQuoteBody({ province: "ON", mode: "x" }).ok).toBe(false);
    const r = parseQuoteBody({ province: "ON", mode: "rogers", selections: { rogers: { mobileLines: [{ planId: "rogers-mobile-40", qty: 999 }, { planId: "a", qty: 2 }], landlineQty: -3 } } });
    expect(r.ok && r.value.input.selections.rogers?.mobileLines).toEqual([{ planId: "a", qty: 2 }]);
    expect(r.ok && r.value.input.selections.rogers?.landlineQty).toBe(0);
  });
});

describe("referral milestones", () => {
  const draft: SubmissionDraft = { provider: "bell", businessName: "Acme", contactName: "Jo", phone: "416-555-0100", email: "jo@acme.test", serviceAddress: "1 Main St", province: "ON", quoteRef: "WQ-2026-000001", quotePdfAttached: true, consentGiven: true, consentRecordedAt: "2026-12-16" };
  it("requires milestones in order and dates that do not go backwards", () => {
    expect(canRecordMilestone({}, "installed", "2026-12-20")).toMatch(/Sale confirmed must be recorded first/);
    expect(canRecordMilestone({ submitted: "2026-12-16", sale_confirmed: "2026-12-18" }, "installed", "2026-12-17")).toMatch(/cannot be dated before/);
    expect(canRecordMilestone({ submitted: "2026-12-16" }, "sale_confirmed", "2026-12-18")).toBeNull();
    expect(canRecordMilestone({ submitted: "2026-12-16" }, "submitted", "2026-12-18")).toMatch(/already recorded/);
    expect(currentMilestone({ submitted: "2026-12-16", sale_confirmed: "2026-12-18" })).toBe("sale_confirmed");
    expect(currentMilestone({})).toBeNull();
  });
  it("keeps pipeline and commission views consistent", () => {
    expect(pipelineStageForMilestone("installed")).toBe("service_activated");
    expect(commissionStatusForMilestone("submitted")).toBe("expected");
    expect(commissionStatusForMilestone("installed")).toBe("earned");
    expect(commissionStatusForMilestone("commission_paid")).toBe("received");
    expect(commissionStatusForMilestone(null)).toBeNull();
  });
  it("partner email carries only referral details", () => {
    const { subject, body } = buildPartnerEmailText({ partnerName: "Harsimran Singh", draft, quoteRef: "WQ-2026-000001", submissionRef: "SUB-0001", sentByName: "Admin" });
    expect(subject).toBe("[BELL] Customer referral SUB-0001 - Bell Business - Acme");
    expect(body).toContain("Hello Harsimran Singh");
    expect(body).toContain("WQ-2026-000001");
    expect(body).not.toMatch(/internal|note:/i);
  });
});
