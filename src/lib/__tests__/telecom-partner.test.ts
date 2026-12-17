import { describe, expect, it } from "vitest";
import { DEFAULT_PARTNER_SETTINGS, forwardReferral, resolvePartnerRecipient, validatePartnerEmail, type OutgoingEmail, type ReferralRecord } from "../telecom/partner";
import type { SubmissionDraft } from "../telecom/submission";
import {
  BELL_DEFAULT_CONFIG, PARTNER_COMMISSION_DEFAULTS, buildProviderReport, commissionForCount, summarizeMonth, validateConfig,
  type PartnerPayment, type PartnerSale,
} from "../telecom/partner-commission";
import { buildPartnerEmailText } from "../telecom/submission";

const draft: SubmissionDraft = { provider: "bell", businessName: "Acme", contactName: "Jo", phone: "416-555-0100", email: "jo@acme.test", serviceAddress: "1 Main St", province: "ON", quoteRef: "WQ-2026-000001", quotePdfAttached: true, consentGiven: true, consentRecordedAt: "2026-12-16T00:00:00Z" };
const referral = (over: Partial<ReferralRecord> = {}): ReferralRecord => ({ id: "r1", ref: "SUB-0001", status: "approved", draft, approvedBy: "admin-1", quoteRef: "WQ-2026-000001", ...over });
const baseArgs = (send: (e: OutgoingEmail) => Promise<{ emailId: string; error?: string }>, r = referral()) => ({
  referral: r, others: [], settings: DEFAULT_PARTNER_SETTINGS, adminId: "admin-1", adminName: "Admin", now: "2026-12-17T10:00:00Z", quotePdfFilename: "q.pdf", send,
});

describe("partner contact", () => {
  it("Mr. Singh (Sarsh Solutions) is the default recipient for BOTH Bell and Rogers (confirmed)", () => {
    expect(DEFAULT_PARTNER_SETTINGS.company).toBe("Sarsh Solutions");
    expect(resolvePartnerRecipient(DEFAULT_PARTNER_SETTINGS, "bell")).toBe("harsimran@sarshsolutions.ca");
    expect(resolvePartnerRecipient(DEFAULT_PARTNER_SETTINGS, "rogers")).toBe("harsimran@sarshsolutions.ca");
  });
  it("a provider with a blank recipient is still blocked, never falling back to the other", () => {
    const s = { ...DEFAULT_PARTNER_SETTINGS, emailByProvider: { bell: "harsimran@sarshsolutions.ca", rogers: null, telus: null } };
    expect(resolvePartnerRecipient(s, "rogers")).toBeNull();
  });
  it("validates a single email address", () => {
    expect(validatePartnerEmail("harsimran@sarshsolutions.ca")).toBeNull();
    expect(validatePartnerEmail("a@b.ca, c@d.ca")).not.toBeNull();
    expect(validatePartnerEmail("nope")).not.toBeNull();
    expect(validatePartnerEmail("")).not.toBeNull();
  });
});

describe("forwardReferral (injected sender - nothing is really sent)", () => {
  it("sends an approved Bell referral to the Bell recipient with an idempotency key", async () => {
    const sent: OutgoingEmail[] = [];
    const r = await forwardReferral(baseArgs(async (e) => { sent.push(e); return { emailId: "em1" }; }));
    expect(r.ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("harsimran@sarshsolutions.ca");
    expect(sent[0].requestKey).toBe("telecom-referral-r1");
    expect(sent[0].body).toContain("Hello Mr. Singh");
    if (r.ok) expect(r.patch).toMatchObject({ status: "sent", sentBy: "admin-1", submittedOn: "2026-12-17", emailId: "em1" });
  });
  it("blocks unapproved, no-consent, no-recipient (Rogers) and duplicate referrals without sending", async () => {
    let calls = 0;
    const send = async () => { calls++; return { emailId: "x" }; };
    expect((await forwardReferral(baseArgs(send, referral({ status: "pending_approval", approvedBy: null })))).ok).toBe(false);
    expect((await forwardReferral(baseArgs(send, referral({ draft: { ...draft, consentGiven: false, consentRecordedAt: null } })))).ok).toBe(false);
    const rogers = await forwardReferral({ ...baseArgs(send, referral({ draft: { ...draft, provider: "rogers" } })), settings: { ...DEFAULT_PARTNER_SETTINGS, emailByProvider: { bell: "harsimran@sarshsolutions.ca", rogers: null, telus: null } } });
    expect(rogers).toEqual({ ok: false, reason: "No partner email is configured for Rogers referrals." });
    const dup = await forwardReferral({ ...baseArgs(send), others: [{ id: "r0", draft, status: "sent" }] });
    expect(dup.ok).toBe(false);
    expect(calls).toBe(0);
  });
  it("reports a send failure and does not mark the referral sent", async () => {
    const r = await forwardReferral(baseArgs(async () => ({ emailId: "", error: "provider down" })));
    expect(r).toEqual({ ok: false, reason: "The email could not be sent: provider down" });
  });
  it("the partner email never contains commission or financial information", () => {
    const { subject, body } = buildPartnerEmailText({ partnerName: "Mr. Singh", draft, quoteRef: "WQ-2026-000001", submissionRef: "SUB-0001", sentByName: "Admin" });
    for (const text of [subject, body]) expect(text).not.toMatch(/commission|payout|earning|revenue|tier|\$\d/i);
  });
});

describe("partner commission - Bell structure", () => {
  const c = BELL_DEFAULT_CONFIG;
  it("defaults to $75 base, 100/150/200% tiers, flagged unconfirmed", () => {
    expect(c.baseCents).toBe(7500);
    expect(c.tiers).toEqual([{ minSales: 1, multiplierBp: 10000 }, { minSales: 11, multiplierBp: 15000 }, { minSales: 21, multiplierBp: 20000 }]);
    expect(c.confirmedByPartner).toBe(false);
    expect(validateConfig(c)).toEqual([]);
  });
  it("retroactive: all sales at the reached tier's rate", () => {
    expect(commissionForCount(c, 0)).toBe(0);
    expect(commissionForCount(c, 10)).toBe(75000);
    expect(commissionForCount(c, 11)).toBe(11 * 11250);
    expect(commissionForCount(c, 21)).toBe(21 * 15000);
  });
  it("marginal: each sale at the tier of its own position", () => {
    const m = { ...c, method: "marginal" as const };
    expect(commissionForCount(m, 10)).toBe(75000);
    expect(commissionForCount(m, 11)).toBe(75000 + 11250);
    expect(commissionForCount(m, 21)).toBe(75000 + 10 * 11250 + 15000);
  });
  it("the base amount and thresholds are configurable", () => {
    const custom = { ...c, baseCents: 10000, tiers: [{ minSales: 1, multiplierBp: 10000 }, { minSales: 6, multiplierBp: 12500 }] };
    expect(validateConfig(custom)).toEqual([]);
    expect(commissionForCount(custom, 6)).toBe(6 * 12500);
    expect(validateConfig({ ...c, baseCents: 0 }).length).toBeGreaterThan(0);
    expect(validateConfig({ ...c, tiers: [{ minSales: 1, multiplierBp: 10000 }, { minSales: 1, multiplierBp: 15000 }] }).length).toBeGreaterThan(0);
    expect(validateConfig({ ...c, tiers: [{ minSales: 2, multiplierBp: 10000 }] }).length).toBeGreaterThan(0);
  });
});

describe("partner commission - monthly summary and recalculation", () => {
  const sale = (i: number, status: PartnerSale["status"] = "confirmed", month = "2026-12"): PartnerSale => ({ id: `s${i}-${status}`, provider: "bell", status, confirmedOn: `${month}-10`, adjustmentCents: 0 });
  const pay = (amountCents: number, forMonth = "2026-12"): PartnerPayment => ({ id: `p${amountCents}`, provider: "bell", receivedOn: "2027-01-05", forMonth, amountCents, statementRef: null });
  const many = (n: number, status: PartnerSale["status"] = "confirmed") => Array.from({ length: n }, (_, i) => sale(i, status));

  it("reports tier, per-sale, estimated, earned, received, outstanding and sales to next tier", () => {
    const s = summarizeMonth(BELL_DEFAULT_CONFIG, [...many(8), ...Array.from({ length: 3 }, (_, i) => sale(100 + i, "pending"))], [pay(30000)], "2026-12");
    expect(s).toMatchObject({ confirmedSales: 8, pendingSales: 3, tierNumber: 1, perSaleCents: 7500, earnedCents: 60000, receivedCents: 30000, outstandingCents: 30000, salesToNextTier: 3, reconciliation: "underpaid" });
    expect(s.estimatedCents).toBe(11 * 11250); // if the 3 pending sales also confirm -> tier 2
  });
  it("recalculates when a sale is confirmed, cancelled or adjusted", () => {
    const base = many(11);
    expect(summarizeMonth(BELL_DEFAULT_CONFIG, base, [], "2026-12")).toMatchObject({ tierNumber: 2, earnedCents: 123750, salesToNextTier: 10 });
    const cancelled = base.map((x, i) => (i === 0 ? { ...x, status: "cancelled" as const } : x));
    expect(summarizeMonth(BELL_DEFAULT_CONFIG, cancelled, [], "2026-12")).toMatchObject({ confirmedSales: 10, tierNumber: 1, earnedCents: 75000 }); // drops back a tier
    const adjusted = base.map((x, i) => (i === 0 ? { ...x, adjustmentCents: -2500 } : x));
    expect(summarizeMonth(BELL_DEFAULT_CONFIG, adjusted, [], "2026-12").earnedCents).toBe(123750 - 2500);
    expect(summarizeMonth(BELL_DEFAULT_CONFIG, [...base, sale(99)], [], "2026-12").earnedCents).toBe(12 * 11250);
  });
  it("top tier has no next tier; overpayment and reconciliation are reported", () => {
    const top = summarizeMonth(BELL_DEFAULT_CONFIG, many(21), [pay(400000)], "2026-12");
    expect(top).toMatchObject({ tierNumber: 3, salesToNextTier: null, earnedCents: 315000, overpaidCents: 85000, outstandingCents: 0, reconciliation: "overpaid" });
    expect(summarizeMonth(BELL_DEFAULT_CONFIG, many(2), [pay(15000)], "2026-12").reconciliation).toBe("reconciled");
    expect(summarizeMonth(BELL_DEFAULT_CONFIG, [], [], "2026-12").reconciliation).toBe("no_activity");
  });
  it("a chargeback payment reduces what has been received", () => {
    const s = summarizeMonth(BELL_DEFAULT_CONFIG, many(2), [pay(15000), pay(-7500)], "2026-12");
    expect(s).toMatchObject({ receivedCents: 7500, outstandingCents: 7500 });
  });
});

describe("partner commission - provider reports", () => {
  it("Rogers has no structure: it is reported as not configured and never uses Bell's", () => {
    expect(PARTNER_COMMISSION_DEFAULTS.rogers).toBeNull();
    const r = buildProviderReport({ provider: "rogers", config: PARTNER_COMMISSION_DEFAULTS.rogers, sales: [], payments: [], currentMonth: "2026-12" });
    expect(r.configured).toBe(false);
  });
  it("builds monthly and yearly history, keeping providers separate", () => {
    const sales: PartnerSale[] = [
      ...Array.from({ length: 2 }, (_, i) => ({ id: `a${i}`, provider: "bell" as const, status: "confirmed" as const, confirmedOn: "2026-11-05", adjustmentCents: 0 })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `b${i}`, provider: "bell" as const, status: "confirmed" as const, confirmedOn: "2026-12-05", adjustmentCents: 0 })),
      { id: "r", provider: "rogers" as const, status: "confirmed" as const, confirmedOn: "2026-12-05", adjustmentCents: 0 },
    ];
    const r = buildProviderReport({ provider: "bell", config: BELL_DEFAULT_CONFIG, sales, payments: [], currentMonth: "2026-12" });
    expect(r.configured && r.months.map((m) => m.month)).toEqual(["2026-12", "2026-11"]);
    expect(r.configured && r.years).toEqual([{ year: "2026", confirmedSales: 5, earnedCents: 37500, receivedCents: 0, outstandingCents: 37500 }]);
  });
});
