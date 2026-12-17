import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "../telecom/catalogue";
import { DEFAULT_PARTNER_SETTINGS, type PartnerSettings } from "../telecom/partner";
import { BELL_DEFAULT_CONFIG } from "../telecom/partner-commission";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, type QuoteDocument } from "../telecom/quote-document";
import { applicablePromotions, DEFAULT_PROMOTIONS, promotionNotice, validatePromotion, type Promotion } from "../telecom/promotions";
import { recordFollowUp, recordQuoteResponse } from "../telecom/workflow";
import { buildQuote } from "../telecom/quote-engine";
import { TELECOM_BRAND_LINES } from "../telecom/config";
import { submissionDedupeKeys } from "../telecom/submission";
import {
  approveReferral, cancelCommissionSale, emailQuote, forwardApprovedReferral, recordMilestone, recordPartnerPayment,
  rejectReferral, saveCommissionSettings, savePartnerEmails, submitReferral,
  type Actor, type AuditEntry, type QuoteRow, type ReferralRow, type TelecomRepo,
} from "../telecom/workflow";

// TEST RECORDS ONLY: fictional customers, an in-memory repo and fake senders.
const admin: Actor = { id: "admin-1", name: "Test Admin", level: "admin" };
const agent: Actor = { id: "agent-1", name: "Test Agent", level: "agent" };
const otherAgent: Actor = { id: "agent-2", name: "Other Agent", level: "agent" };
const NOW = "2026-12-17T10:00:00.000Z";

function makeDoc(over: Partial<QuoteDocument> = {}): QuoteDocument {
  const doc = buildQuoteDocument({
    ref: "WQ-2026-000001", issuedOn: "2026-12-17", validityDays: 30,
    customer: { businessName: "Test Bakery Ltd.", contactName: "Pat Tester", email: "pat@test-bakery.invalid", phone: "416-555-0101", serviceAddress: "1 Test St", city: "Toronto" },
    input: { province: "ON", mode: "compare", asOf: "2026-12-17", selections: { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } }, currentMonthlyBillCents: null },
    catalogue: MOCK_CATALOGUE,
  });
  // The sample catalogue has unconfirmed taxes (so it is a preview); force a real quote for the workflow tests.
  return { ...doc, isPreview: false, previewReason: null, ...over };
}

class MemRepo implements TelecomRepo {
  quotes = new Map<string, QuoteRow>();
  referrals = new Map<string, ReferralRow>();
  keys = new Map<string, string>(); // key -> referral id
  settings: PartnerSettings = structuredClone(DEFAULT_PARTNER_SETTINGS);
  audits: AuditEntry[] = [];
  commissionSales: { provider: string; referralId: string; confirmedOn: string }[] = [];
  payments: unknown[] = [];
  commissionConfig: unknown = null;
  cancelled: unknown[] = [];
  n = 0;
  failKeyInsert = false;
  addQuote(createdBy: string, doc = makeDoc(), id = `q${++this.n}`, status: QuoteRow["status"] = "accepted"): QuoteRow {
    const q: QuoteRow = { id, ref: doc.ref, document: doc, status, createdBy, sentAt: status === "draft" ? null : "2026-12-10T10:00:00.000Z", emailId: null, followUpsDone: 0, leadId: null };
    this.quotes.set(id, q);
    return q;
  }
  async getQuote(id: string) { return this.quotes.get(id) ?? null; }
  async markQuoteSent(id: string, p: { sentAt: string; emailId: string }) { Object.assign(this.quotes.get(id)!, { status: "sent", sentAt: p.sentAt, emailId: p.emailId }); }
  async markQuoteResent(id: string, p: { emailId: string }) { this.quotes.get(id)!.emailId = p.emailId; }
  async countQuoteResends(id: string) { return this.audits.filter((a) => a.entityId === id && a.action === "resent").length; }
  async recordQuoteOutcome(id: string, p: { status: "accepted" | "declined" }) { this.quotes.get(id)!.status = p.status; }
  async recordQuoteFollowUp(id: string, p: { followUpsDone: number }) { this.quotes.get(id)!.followUpsDone = p.followUpsDone; }
  async getReferral(id: string) { return this.referrals.get(id) ?? null; }
  async listReferrals() { return [...this.referrals.values()]; }
  async findKeyOwners(keys: string[]) {
    return keys.filter((k) => this.keys.has(k)).map((k) => ({ key: k, referralRef: this.referrals.get(this.keys.get(k)!)!.ref }));
  }
  async insertReferral(a: { provider: "bell" | "rogers"; quoteId: string; draft: ReferralRow["draft"]; createdBy: string; consentRecordedAt: string }) {
    const id = `r${++this.n}`; const ref = `SUB-${String(this.n).padStart(4, "0")}`;
    this.referrals.set(id, { id, ref, provider: a.provider, quoteId: a.quoteId, quoteRef: this.quotes.get(a.quoteId)!.ref, draft: a.draft, status: "draft", createdBy: a.createdBy, approvedBy: null, approvedAt: null, consentRecordedAt: a.consentRecordedAt, sentAt: null, emailId: null, submittedOn: null, saleConfirmedOn: null, installedOn: null, commissionPaidOn: null });
    return { id, ref };
  }
  async insertKeys(referralId: string, keys: string[]) {
    if (this.failKeyInsert || keys.some((k) => this.keys.has(k))) return "conflict" as const;
    keys.forEach((k) => this.keys.set(k, referralId));
    return "ok" as const;
  }
  async releaseKeys(referralId: string) { for (const [k, v] of this.keys) if (v === referralId) this.keys.delete(k); }
  async patchReferral(id: string, p: Partial<ReferralRow> & Record<string, unknown>) { Object.assign(this.referrals.get(id)!, p); }
  async getPartnerSettings() { return this.settings; }
  async savePartnerSettings(s: { bell: string | null; rogers: string | null }) { this.settings.emailByProvider = { ...this.settings.emailByProvider, bell: s.bell, rogers: s.rogers }; }
  async confirmCommissionSale(a: { provider: string; referralId: string; confirmedOn: string }) { this.commissionSales.push(a); }
  async addPayment(a: unknown) { this.payments.push(a); }
  async saveCommissionConfig(c: unknown) { this.commissionConfig = c; }
  async cancelCommissionSale(a: unknown) { this.cancelled.push(a); }
  async audit(e: AuditEntry) { this.audits.push(e); }
}

const render = async () => Buffer.from("%PDF-test");
const consent = { checkRecipient: async () => null, unsubscribeUrl: async (e: string) => `https://example.test/unsubscribe/tok-${e.length}`, siteUrl: "https://example.test" };

async function submitted(repo: MemRepo, provider: "bell" | "rogers" = "bell", who = agent) {
  const q = repo.addQuote(who.id);
  const r = await submitReferral({ repo, actor: who, quoteId: q.id, provider, now: NOW, consentGiven: true, phone: "" });
  if (!r.ok) throw new Error(r.error);
  return { q, id: r.id };
}

describe("emailQuote", () => {
  it("emails a real quote once, with PDF, request key, status and follow-up scheduled", async () => {
    const repo = new MemRepo(); const q = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "draft");
    const sent: { to: string; requestKey: string; filename: string }[] = [];
    const res = await emailQuote({ repo, actor: agent, quoteId: q.id, now: NOW, render, ...consent, send: async (m) => { sent.push(m); return { emailId: "em1" }; } });
    expect(res).toEqual({ ok: true, emailId: "em1" });
    expect(sent).toEqual([expect.objectContaining({ to: "pat@test-bakery.invalid", requestKey: `telecom-quote-${q.id}` })]);
    expect(repo.quotes.get(q.id)).toMatchObject({ status: "sent", emailId: "em1" });
    expect(repo.audits.at(-1)).toMatchObject({ action: "emailed", entityType: "quote" });
    // second attempt (double click / second tab) is refused without sending
    const again = await emailQuote({ repo, actor: agent, quoteId: q.id, now: NOW, render, ...consent, send: async () => { throw new Error("must not send"); } });
    expect(again.ok).toBe(false);
  });
  it("never emails a preview quote, an incomplete customer, or someone else's quote", async () => {
    const repo = new MemRepo();
    const send = async () => { throw new Error("must not send"); };
    const preview = repo.addQuote(agent.id, makeDoc({ isPreview: true, previewReason: "Taxes unconfirmed" }), `q${++repo.n}`, "draft");
    expect((await emailQuote({ repo, actor: agent, quoteId: preview.id, now: NOW, render, ...consent, send })).ok).toBe(false);
    const noEmail = repo.addQuote(agent.id, makeDoc({ customer: { ...makeDoc().customer, email: "" } }), `q${++repo.n}`, "draft");
    expect((await emailQuote({ repo, actor: agent, quoteId: noEmail.id, now: NOW, render, ...consent, send })).ok).toBe(false);
    const mine = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "draft");
    expect((await emailQuote({ repo, actor: otherAgent, quoteId: mine.id, now: NOW, render, ...consent, send })).ok).toBe(false);
  });
  it("a provider/email failure leaves the quote as a draft", async () => {
    const repo = new MemRepo(); const q = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "draft");
    const res = await emailQuote({ repo, actor: agent, quoteId: q.id, now: NOW, render, ...consent, send: async () => ({ emailId: "", error: "boom" }) });
    expect(res.ok).toBe(false);
    expect(repo.quotes.get(q.id)!.status).toBe("draft");
  });
});

describe("referral submit -> approve -> forward", () => {
  it("agents submit for approval only; nothing is emailed; consent + provider are recorded", async () => {
    const repo = new MemRepo();
    const { id } = await submitted(repo, "rogers");
    const r = repo.referrals.get(id)!;
    expect(r).toMatchObject({ provider: "rogers", status: "pending_approval", createdBy: "agent-1" });
    expect(r.draft.consentRecordedAt).toBe(NOW);
    expect(repo.audits.at(-1)).toMatchObject({ action: "submitted_for_approval" });
  });
  it("requires consent, a real quote, and the provider to be on the quote; agents only use their own quotes", async () => {
    const repo = new MemRepo();
    const q = repo.addQuote(agent.id);
    expect((await submitReferral({ repo, actor: agent, quoteId: q.id, provider: "bell", now: NOW, consentGiven: false, phone: "" })).ok).toBe(false);
    expect((await submitReferral({ repo, actor: otherAgent, quoteId: q.id, provider: "bell", now: NOW, consentGiven: true, phone: "" })).ok).toBe(false);
    const prev = repo.addQuote(agent.id, makeDoc({ isPreview: true }));
    expect((await submitReferral({ repo, actor: agent, quoteId: prev.id, provider: "bell", now: NOW, consentGiven: true, phone: "" })).ok).toBe(false);
    const bellOnly = repo.addQuote(agent.id, { ...makeDoc(), providers: makeDoc().providers.filter((p) => p.provider === "bell") });
    const res = await submitReferral({ repo, actor: agent, quoteId: bellOnly.id, provider: "rogers", now: NOW, consentGiven: true, phone: "" });
    expect(res).toMatchObject({ ok: false });
    expect(repo.referrals.size).toBe(0);
  });
  it("blocks duplicates per provider, but Bell and Rogers referrals for one customer are independent", async () => {
    const repo = new MemRepo();
    await submitted(repo, "bell");
    const q2 = repo.addQuote(agent.id);
    const dup = await submitReferral({ repo, actor: agent, quoteId: q2.id, provider: "bell", now: NOW, consentGiven: true, phone: "" });
    expect(dup).toMatchObject({ ok: false });
    expect((dup as { error: string }).error).toContain("already exists");
    const rogers = await submitReferral({ repo, actor: agent, quoteId: q2.id, provider: "rogers", now: NOW, consentGiven: true, phone: "" });
    expect(rogers.ok).toBe(true);
  });
  it("a lost race on the dedupe keys withdraws the new referral", async () => {
    const repo = new MemRepo(); repo.failKeyInsert = true;
    const q = repo.addQuote(agent.id);
    const res = await submitReferral({ repo, actor: agent, quoteId: q.id, provider: "bell", now: NOW, consentGiven: true, phone: "" });
    expect(res.ok).toBe(false);
    expect([...repo.referrals.values()][0].status).toBe("rejected");
  });
  it("only an admin approves; an unapproved referral can never be forwarded or emailed", async () => {
    const repo = new MemRepo(); const { id } = await submitted(repo);
    expect((await approveReferral({ repo, actor: agent, referralId: id, now: NOW })).ok).toBe(false);
    let sends = 0;
    const send = async () => { sends++; return { emailId: "em" }; };
    expect((await forwardApprovedReferral({ repo, actor: admin, referralId: id, now: NOW, render, send })).ok).toBe(false);
    expect((await forwardApprovedReferral({ repo, actor: agent, referralId: id, now: NOW, render, send })).ok).toBe(false);
    expect(sends).toBe(0);
    expect((await approveReferral({ repo, actor: admin, referralId: id, now: NOW })).ok).toBe(true);
    expect(repo.referrals.get(id)).toMatchObject({ status: "approved", approvedBy: "admin-1" });
  });
  it("forwards an approved Bell and an approved Rogers referral to Mr. Singh, clearly labelled, with no financial info", async () => {
    const repo = new MemRepo();
    const bell = await submitted(repo, "bell");
    const rogers = await submitted(repo, "rogers");
    const out: { to: string; subject: string; body: string; requestKey: string; pdf: Buffer }[] = [];
    for (const [id] of [[bell.id], [rogers.id]]) {
      await approveReferral({ repo, actor: admin, referralId: id, now: NOW });
      const r = await forwardApprovedReferral({ repo, actor: admin, referralId: id, now: NOW, render, send: async (m) => { out.push(m); return { emailId: `em-${id}` }; } });
      expect(r).toEqual({ ok: true, to: "harsimran@sarshsolutions.ca" });
    }
    expect(out[0].subject).toContain("[BELL]"); expect(out[0].body).toContain("PROVIDER: BELL BUSINESS");
    expect(out[1].subject).toContain("[ROGERS]"); expect(out[1].body).toContain("PROVIDER: ROGERS BUSINESS");
    expect(out[0].body).not.toMatch(/commission|\$75|payout|tier/i);
    expect(out[0].pdf.length).toBeGreaterThan(0);
    expect(repo.referrals.get(bell.id)).toMatchObject({ status: "sent", submittedOn: "2026-12-17", emailId: `em-${bell.id}` });
    expect(repo.audits.filter((a) => a.action === "forwarded_to_partner")).toHaveLength(2);
  });
  it("never sends twice: status check and the email layer's request key both stop a repeat", async () => {
    const repo = new MemRepo(); const { id } = await submitted(repo);
    await approveReferral({ repo, actor: admin, referralId: id, now: NOW });
    let sends = 0;
    await forwardApprovedReferral({ repo, actor: admin, referralId: id, now: NOW, render, send: async () => { sends++; return { emailId: "em1" }; } });
    const again = await forwardApprovedReferral({ repo, actor: admin, referralId: id, now: NOW, render, send: async () => { sends++; return { emailId: "em2" }; } });
    expect(again.ok).toBe(false);
    expect(sends).toBe(1);
    // concurrent second request: status not yet updated but the email layer reports a duplicate key
    const repo2 = new MemRepo(); const s2 = await submitted(repo2);
    await approveReferral({ repo: repo2, actor: admin, referralId: s2.id, now: NOW });
    const dup = await forwardApprovedReferral({ repo: repo2, actor: admin, referralId: s2.id, now: NOW, render, send: async () => ({ emailId: "em1", error: "dup", duplicate: true }) });
    expect(dup.ok).toBe(false);
    expect(repo2.referrals.get(s2.id)!.status).toBe("approved");
  });
  it("a blank recipient blocks approval and forwarding for that provider only", async () => {
    const repo = new MemRepo(); repo.settings.emailByProvider.rogers = null;
    const r = await submitted(repo, "rogers");
    const res = await approveReferral({ repo, actor: admin, referralId: r.id, now: NOW });
    expect(res).toEqual({ ok: false, error: "No partner email is configured for Rogers Business referrals." });
    const b = await submitted(repo, "bell");
    expect((await approveReferral({ repo, actor: admin, referralId: b.id, now: NOW })).ok).toBe(true);
  });
  it("rejecting records the reason and frees the customer to be referred again", async () => {
    const repo = new MemRepo(); const { id } = await submitted(repo);
    expect((await rejectReferral({ repo, actor: agent, referralId: id, reason: "x" })).ok).toBe(false);
    expect((await rejectReferral({ repo, actor: admin, referralId: id, reason: "" })).ok).toBe(false);
    expect((await rejectReferral({ repo, actor: admin, referralId: id, reason: "Wrong address" })).ok).toBe(true);
    expect(repo.referrals.get(id)).toMatchObject({ status: "rejected" });
    expect(repo.keys.size).toBe(0);
    const q = repo.addQuote(agent.id);
    expect((await submitReferral({ repo, actor: agent, quoteId: q.id, provider: "bell", now: NOW, consentGiven: true, phone: "" })).ok).toBe(true);
  });
  it("dedupe keys are provider-scoped", () => {
    const d = (await_provider: "bell" | "rogers") => submissionDedupeKeys({ provider: await_provider, phone: "416-555-0101", email: "a@b.ca", serviceAddress: "1 Test St" });
    expect(d("bell").some((k) => d("rogers").includes(k))).toBe(false);
  });
});

describe("milestones create the admin-only commission sale", () => {
  it("records in order; sale_confirmed creates a commission sale; agents cannot record", async () => {
    const repo = new MemRepo(); const { id } = await submitted(repo);
    await approveReferral({ repo, actor: admin, referralId: id, now: NOW });
    expect((await recordMilestone({ repo, actor: admin, referralId: id, milestone: "sale_confirmed", date: "2026-12-18" })).ok).toBe(false); // not sent yet
    await forwardApprovedReferral({ repo, actor: admin, referralId: id, now: NOW, render, send: async () => ({ emailId: "em" }) });
    expect((await recordMilestone({ repo, actor: agent, referralId: id, milestone: "sale_confirmed", date: "2026-12-18" })).ok).toBe(false);
    expect((await recordMilestone({ repo, actor: admin, referralId: id, milestone: "installed", date: "2026-12-19" })).ok).toBe(false); // out of order
    expect((await recordMilestone({ repo, actor: admin, referralId: id, milestone: "sale_confirmed", date: "2026-12-18" })).ok).toBe(true);
    expect(repo.commissionSales).toEqual([{ provider: "bell", referralId: id, confirmedOn: "2026-12-18", actorId: "admin-1" }]);
    expect((await recordMilestone({ repo, actor: admin, referralId: id, milestone: "sale_confirmed", date: "2026-12-18" })).ok).toBe(false); // no double-count
    expect((await recordMilestone({ repo, actor: admin, referralId: id, milestone: "installed", date: "2026-12-20" })).ok).toBe(true);
    expect((await recordMilestone({ repo, actor: admin, referralId: id, milestone: "commission_paid", date: "2026-12-21" })).ok).toBe(true);
    expect(repo.commissionSales).toHaveLength(1);
  });
});

describe("admin-only settings and commission actions", () => {
  it("partner emails: admin only, validated, blank = blocked", async () => {
    const repo = new MemRepo();
    expect((await savePartnerEmails({ repo, actor: agent, bell: "a@b.ca", rogers: "a@b.ca" })).ok).toBe(false);
    expect((await savePartnerEmails({ repo, actor: admin, bell: "bad", rogers: "a@b.ca" })).ok).toBe(false);
    expect((await savePartnerEmails({ repo, actor: admin, bell: "x@sarshsolutions.ca", rogers: "" })).ok).toBe(true);
    expect(repo.settings.emailByProvider).toMatchObject({ bell: "x@sarshsolutions.ca", rogers: null });
  });
  it("agents cannot touch any commission operation", async () => {
    const repo = new MemRepo();
    expect((await recordPartnerPayment({ repo, actor: agent, provider: "bell", receivedOn: "2026-12-10", forMonth: "2026-11", amountCents: 100, statementRef: "", note: "" })).ok).toBe(false);
    expect((await saveCommissionSettings({ repo, actor: agent, config: BELL_DEFAULT_CONFIG })).ok).toBe(false);
    expect((await cancelCommissionSale({ repo, actor: agent, saleId: "s", cancelledOn: "2026-12-10", adjustmentCents: 0, note: "" })).ok).toBe(false);
    expect(repo.payments).toHaveLength(0); expect(repo.commissionConfig).toBeNull(); expect(repo.cancelled).toHaveLength(0);
  });
  it("admin payments and settings are validated and audited", async () => {
    const repo = new MemRepo();
    expect((await recordPartnerPayment({ repo, actor: admin, provider: "bell", receivedOn: "2026-12-10", forMonth: "2026-13", amountCents: 100, statementRef: "", note: "" })).ok).toBe(false);
    expect((await recordPartnerPayment({ repo, actor: admin, provider: "bell", receivedOn: "2026-12-10", forMonth: "2026-11", amountCents: 0, statementRef: "", note: "" })).ok).toBe(false);
    expect((await recordPartnerPayment({ repo, actor: admin, provider: "bell", receivedOn: "2026-12-10", forMonth: "2026-11", amountCents: -2500, statementRef: "S1", note: "chargeback" })).ok).toBe(true);
    expect((await saveCommissionSettings({ repo, actor: admin, config: { ...BELL_DEFAULT_CONFIG, baseCents: 0 } })).ok).toBe(false);
    expect((await saveCommissionSettings({ repo, actor: admin, config: { ...BELL_DEFAULT_CONFIG, baseCents: 8000, confirmedByPartner: true } })).ok).toBe(true);
    expect(repo.audits.map((a) => a.action)).toEqual(expect.arrayContaining(["recorded", "updated"]));
  });
  it("the audit trail never contains commission amounts for referral actions", async () => {
    const repo = new MemRepo(); const { id } = await submitted(repo);
    await approveReferral({ repo, actor: admin, referralId: id, now: NOW });
    expect(JSON.stringify(repo.audits.filter((a) => a.entityType === "referral"))).not.toMatch(/commission|cents/i);
  });
});


// ------------------------------------------------ quote enhancements (test records only)
const ROGERS_PROMO: Promotion = { ...DEFAULT_PROMOTIONS[0], eligibilityConfirmed: true, eligibility: "Test eligibility text." };
const docWithPromos = (promotions: Promotion[], over: { province?: "ON" | "QC"; mode?: "bell" | "rogers" | "compare"; asOf?: string } = {}) =>
  buildQuoteDocument({
    ref: "WQ-2026-000002", issuedOn: "2026-12-17", validityDays: 30,
    customer: { businessName: "Test Bakery Ltd.", contactName: "Pat Tester", email: "pat@test-bakery.invalid", phone: "", serviceAddress: "1 Test St", city: "Toronto" },
    input: { province: over.province ?? "ON", mode: over.mode ?? "compare", asOf: over.asOf ?? "2026-12-17", selections: { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } }, currentMonthlyBillCents: null },
    catalogue: MOCK_CATALOGUE, promotions,
  });

describe("Rogers CA$600 promotion", () => {
  it("is a Rogers-only bill credit and never reaches a Bell quote", () => {
    const doc = docWithPromos([ROGERS_PROMO]);
    expect((doc.providers.find((p) => p.provider === "bell")!.billCredits ?? []).some((c) => c.text.includes("600"))).toBe(false);
    const rogers = doc.providers.find((p) => p.provider === "rogers")!.billCredits!;
    expect(rogers).toHaveLength(1);
    expect(rogers[0].text).toBe("CA$600.00 one-time bill credit applied to your bill");
    expect(applicablePromotions([{ ...ROGERS_PROMO, provider: "bell" }], { provider: "rogers", province: "ON", asOf: "2026-12-17" })).toEqual([]);
  });
  it("never changes any total, tax or saving", () => {
    const withPromo = docWithPromos([ROGERS_PROMO]);
    const without = docWithPromos([]);
    for (const [a, b] of withPromo.providers.map((p, i) => [p, without.providers[i]] as const)) {
      expect(a.monthlyTotal).toBe(b.monthlyTotal);
      expect(a.subtotal).toBe(b.subtotal);
      expect(a.taxes).toEqual(b.taxes);
      expect(a.discounts).toEqual(b.discounts);
    }
    expect(JSON.stringify(buildQuote({ province: "ON", mode: "rogers", asOf: "2026-12-17", selections: { rogers: { internetId: "rogers-1500-fttb" } } }, MOCK_CATALOGUE))).not.toContain("600");
  });
  it("is described as a bill credit - not cash back or a monthly discount", () => {
    const n = promotionNotice(ROGERS_PROMO);
    expect(n.detail).toBe("CA$600.00 bill credit applied to your second invoice on your Rogers account.");
    // no cash-back / monthly-discount claim, no month of application, no request to confirm eligibility
    for (const t of [n.detail, n.headline, promotionNotice(DEFAULT_PROMOTIONS[0]).detail]) expect(t).not.toMatch(/cash back|monthly discount|month \d|confirm|eligib/i);
  });
  it("honours province, plan, start/expiry and the active switch", () => {
    const a = (p: Partial<Promotion>, args: Partial<{ province: "ON" | "QC"; internetId: string | null; asOf: string }> = {}) =>
      applicablePromotions([{ ...ROGERS_PROMO, ...p }], { provider: "rogers", province: args.province ?? "ON", internetId: "internetId" in args ? args.internetId : "rogers-1500-fttb", asOf: args.asOf ?? "2026-12-17" }).length;
    expect(a({})).toBe(1);
    expect(a({}, { province: "QC" })).toBe(0); // default is Ontario only
    expect(a({ provinces: [] }, { province: "QC" })).toBe(1); // admin opened every province
    expect(a({ planIds: ["rogers-1500-fttb"] })).toBe(1);
    expect(a({ planIds: ["rogers-1500-nonfttb"] })).toBe(0);
    expect(a({ planIds: ["rogers-1500-fttb"] }, { internetId: null })).toBe(0);
    expect(a({ expiresOn: "2026-12-16" })).toBe(0);
    expect(a({ expiresOn: "2026-12-17" })).toBe(1); // inclusive
    expect(a({ startsOn: "2026-12-18" })).toBe(0);
    expect(a({ active: false })).toBe(0);
  });
  it("validates admin edits", () => {
    expect(validatePromotion(ROGERS_PROMO)).toEqual([]);
    expect(validatePromotion({ ...ROGERS_PROMO, amountCents: 0 })).not.toEqual([]);
    expect(validatePromotion({ ...ROGERS_PROMO, startsOn: "2027-01-02", expiresOn: "2027-01-01" })).not.toEqual([]);
    expect(validatePromotion({ ...ROGERS_PROMO, eligibility: " " })).not.toEqual([]);
  });
});

describe("branding and customer email", () => {
  it("carries the three brand lines, the dealer notice and the promotion in text and HTML", () => {
    const doc = docWithPromos([ROGERS_PROMO]);
    expect(doc.brandLines).toEqual([...TELECOM_BRAND_LINES]);
    const text = buildQuoteEmailText(doc, "Test Agent", { unsubscribeUrl: "https://example.test/unsubscribe/abc" }).body;
    const html = buildQuoteEmailHtml(doc, "Test Agent", { siteUrl: "https://example.test/", unsubscribeUrl: "https://example.test/unsubscribe/abc" });
    for (const body of [text, html]) {
      expect(body).toContain("Business Telecommunications Solutions");
      expect(body).toContain("Prepared on behalf of Sarsh Solutions, a Bell and Rogers sales partner.");
      expect(body).toContain("not presented as a directly authorized Bell or Rogers dealer");
      expect(body).toContain("CA$600.00 one-time bill credit applied to your bill");
      expect(body).toContain("/unsubscribe/abc");
    }
    expect(html).toContain("https://example.test/telecom-logos/bell-logo.jpg");
    expect(html).toContain("https://example.test/telecom-logos/rogers-logo.jpg");
    expect(text).not.toMatch(/commission/i);
  });
  it("escapes customer-controlled text in the HTML", () => {
    const doc = docWithPromos([]);
    doc.customer.contactName = "<script>alert(1)</script>";
    expect(buildQuoteEmailHtml(doc, "A", { siteUrl: "https://example.test" })).not.toContain("<script>");
  });
  it("a Bell-only quote email mentions no Rogers promotion", () => {
    const doc = docWithPromos([ROGERS_PROMO], { mode: "bell" });
    expect(buildQuoteEmailText(doc, "A").body).not.toContain("600");
  });
});

describe("consent before emailing a quote", () => {
  it("blocks a suppressed / DNC address, sends nothing and audits it", async () => {
    const repo = new MemRepo(); const q = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "draft");
    const res = await emailQuote({ repo, actor: agent, quoteId: q.id, now: NOW, render, ...consent, checkRecipient: async () => "This address has unsubscribed.", send: async () => { throw new Error("must not send"); } });
    expect(res).toEqual({ ok: false, error: "This address has unsubscribed." });
    expect(repo.quotes.get(q.id)!.status).toBe("draft");
    expect(repo.audits.at(-1)).toMatchObject({ action: "email_blocked_consent" });
  });
  it("sends the HTML + text with an unsubscribe link", async () => {
    const repo = new MemRepo(); const q = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "draft");
    let got: { html: string; body: string } | null = null;
    await emailQuote({ repo, actor: agent, quoteId: q.id, now: NOW, render, ...consent, send: async (m) => { got = m; return { emailId: "em1" }; } });
    expect(got!.html).toContain("/unsubscribe/tok-");
    expect(got!.body).toContain("/unsubscribe/tok-");
  });
});

describe("quote responses, follow-ups and conversion", () => {
  it("records accepted/declined only on a sent quote, by its owner or an admin", async () => {
    const repo = new MemRepo();
    const draft = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "draft");
    expect((await recordQuoteResponse({ repo, actor: agent, quoteId: draft.id, response: "accepted", now: NOW })).ok).toBe(false);
    const sent = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "sent");
    expect((await recordQuoteResponse({ repo, actor: otherAgent, quoteId: sent.id, response: "accepted", now: NOW })).ok).toBe(false);
    expect((await recordQuoteResponse({ repo, actor: agent, quoteId: sent.id, response: "accepted", now: NOW })).ok).toBe(true);
    expect(repo.quotes.get(sent.id)!.status).toBe("accepted");
    expect((await recordQuoteResponse({ repo, actor: admin, quoteId: sent.id, response: "declined", now: NOW })).ok).toBe(false); // already final
  });
  it("logs follow-ups on the 2/5/10-day cadence and stops after the last", async () => {
    const repo = new MemRepo(); const q = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "sent");
    const r1 = await recordFollowUp({ repo, actor: agent, quoteId: q.id, now: NOW });
    expect(r1).toEqual({ ok: true, next: "2026-12-15" }); // sent 12-10: next follow-up is day 5
    expect(await recordFollowUp({ repo, actor: agent, quoteId: q.id, now: NOW })).toEqual({ ok: true, next: "2026-12-20" });
    expect(await recordFollowUp({ repo, actor: agent, quoteId: q.id, now: NOW })).toEqual({ ok: true, next: null });
    expect((await recordFollowUp({ repo, actor: otherAgent, quoteId: q.id, now: NOW })).ok).toBe(false);
  });
  it("a referral needs an accepted quotation", async () => {
    const repo = new MemRepo();
    const sentOnly = repo.addQuote(agent.id, makeDoc(), `q${++repo.n}`, "sent");
    const r = await submitReferral({ repo, actor: agent, quoteId: sentOnly.id, provider: "bell", now: NOW, consentGiven: true, phone: "" });
    expect(r.ok).toBe(false);
    await recordQuoteResponse({ repo, actor: agent, quoteId: sentOnly.id, response: "accepted", now: NOW });
    const ok = await submitReferral({ repo, actor: agent, quoteId: sentOnly.id, provider: "bell", now: NOW, consentGiven: true, phone: "" });
    expect(ok.ok).toBe(true);
    expect(repo.referrals.get((ok as { id: string }).id)!.status).toBe("pending_approval"); // still needs admin approval - nothing is emailed
  });
});

describe("quote request lead link", () => {
  it("accepts only a well-formed lead id", async () => {
    const { parseQuoteBody } = await import("../telecom/quote-request");
    const base = { province: "ON", mode: "bell", customer: {}, selections: {} };
    const ok = parseQuoteBody({ ...base, leadId: "11111111-1111-4111-8111-111111111111" });
    expect(ok.ok && ok.value.leadId).toBe("11111111-1111-4111-8111-111111111111");
    for (const bad of ["x", "1; drop table", 5, null]) {
      const r = parseQuoteBody({ ...base, leadId: bad });
      expect(r.ok && r.value.leadId).toBeNull();
    }
  });
});

// ------------------------------------------- provinces + standardized Rogers quotation
import { itemsFor, providerAvailableIn } from "../telecom/catalogue";
import { QUOTE_DISCLAIMER } from "../telecom/quote-engine";
const mkDoc = (province: "ON" | "AB" | "BC" | "QC", mode: "bell" | "rogers" | "compare", sel: Record<string, { internetId?: string }>, promotions: Promotion[] = DEFAULT_PROMOTIONS) =>
  buildQuoteDocument({
    ref: "WQ-2026-000010", issuedOn: "2026-12-17", validityDays: 30,
    customer: { businessName: "Test Bakery Ltd.", contactName: "Pat Tester", email: "pat@test-bakery.invalid", phone: "", serviceAddress: "1 Test St", city: "Calgary" },
    input: { province, mode, asOf: "2026-12-17", selections: sel, currentMonthlyBillCents: null }, catalogue: MOCK_CATALOGUE, promotions,
  });

describe("provinces", () => {
  it("Ontario, Alberta and British Columbia are open; Quebec stays on standby", () => {
    for (const p of ["ON", "AB", "BC"] as const) expect(buildQuote({ province: p, mode: "bell", asOf: "2026-12-17", selections: { bell: { internetId: p === "ON" ? "bell-on-100" : "bell-abbc-1500" } } }, MOCK_CATALOGUE).quotes).toHaveLength(1);
    expect(buildQuote({ province: "QC", mode: "bell", asOf: "2026-12-17", selections: { bell: { internetId: "bell-qc-100" } } }, MOCK_CATALOGUE).quotes).toEqual([]);
  });
  it("Bell 1.5 Gbps in Alberta and British Columbia is CA$75.00 a month", () => {
    for (const p of ["AB", "BC"] as const) {
      expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", p, "2026-12-17").filter((i) => i.speedMbps === 1500).map((i) => i.monthlyCents)).toEqual([7500]);
    }
    expect(itemsFor(MOCK_CATALOGUE, "bell", "internet", "AB", "2026-12-17").some((i) => i.id.startsWith("bell-on-"))).toBe(false); // Ontario pricing never leaks
  });
  it("uses the verified provincial tax: Ontario HST 13%, Alberta GST 5%; both can be issued", () => {
    const on = mkDoc("ON", "bell", { bell: { internetId: "bell-on-100" } });
    expect(on.providers[0].taxes).toEqual([{ name: "HST", amount: "$8.44" }]);
    expect(on.isPreview).toBe(false);
    const ab = mkDoc("AB", "bell", { bell: { internetId: "bell-abbc-1500" } });
    expect(ab.providers[0].taxes).toEqual([{ name: "GST", amount: "$3.75" }]);
    expect(ab.providers[0].monthlyTotal).toBe("$78.75");
    expect(ab.isPreview).toBe(false);
  });
  it("British Columbia is quotable and emailable with GST 5% + PST 7% (12%)", () => {
    const bc = mkDoc("BC", "bell", { bell: { internetId: "bell-abbc-1500" } });
    expect(bc.isPreview).toBe(false);
    expect(canEmailQuoteForTest(bc)).toBe(true);
    const p = bc.providers[0];
    expect(p.taxes.map((t) => t.name)).toEqual(["GST", "PST"]);
    expect([p.subtotal, p.taxes[0].amount, p.taxes[1].amount, p.monthlyTotal]).toEqual(["$75.00", "$3.75", "$5.25", "$84.00"]);
  });
  it("Rogers internet and mobility are offered in Ontario, Alberta and British Columbia; Quebec stays closed", () => {
    for (const prov of ["ON", "AB", "BC", "SK", "MB"] as const) {
      expect(providerAvailableIn(MOCK_CATALOGUE, "rogers", prov, "2026-12-17")).toBe(true);
      const ids = itemsFor(MOCK_CATALOGUE, "rogers", "internet", prov, "2026-12-17").map((i) => i.id);
      if (prov === "ON") expect(ids).toEqual(["rogers-1500-fttb", "rogers-1500-nonfttb"]);
      else expect(ids).toHaveLength(24); // 6 speeds x 3/5-year x internet only/bundled
      // Rogers mobility is quoted in ON, AB, BC (SK/MB have no mobility prices yet)
      expect(itemsFor(MOCK_CATALOGUE, "rogers", "mobility", prov, "2026-12-17").length).toBe(["SK", "MB"].includes(prov) ? 0 : 3);
    }
    expect(itemsFor(MOCK_CATALOGUE, "rogers", "internet", "QC", "2026-12-17")).toEqual([]);
  });
});

function canEmailQuoteForTest(d: QuoteDocument): boolean {
  return !d.isPreview && d.providers.every((p) => p.errors.length === 0);
}

describe("Rogers quotation matches the Bell template", () => {
  const rogers = mkDoc("ON", "rogers", { rogers: { internetId: "rogers-1500-fttb" } }).providers[0];
  const bell = mkDoc("ON", "bell", { bell: { internetId: "bell-on-100" } }).providers[0];
  it("same rows in the same order, with the CA$600.00 bill credit as the promotional credit", () => {
    expect(rogers.internetRows.map((r) => r.label)).toEqual(bell.internetRows.map((r) => r.label));
    expect(rogers.internetRows.map((r) => r.label)).toEqual(["Internet speed", "Monthly cost (before tax)", "Contract length"]);
    expect(Object.fromEntries(rogers.internetRows.map((r) => [r.label, r.value]))).toMatchObject({ "Internet speed": "1.5 Gbps", "Monthly cost (before tax)": "$80.00" });
    expect(rogers.billCredits?.map((c) => c.text)).toEqual(["CA$600.00 one-time bill credit applied to your bill"]);
    expect(rogers.accent).toBe("#DA291C");
    expect(rogers.taxes).toEqual([{ name: "HST", amount: "$10.40" }]);
    expect(rogers.monthlyTotal).toBe("$90.40"); // the credit never changes the monthly total
  });
  it("shows only the single sentence - no eligibility request, no month of application", () => {
    expect(rogers.billCredits?.map((c) => c.text)).toEqual(["CA$600.00 one-time bill credit applied to your bill"]);
    const all = JSON.stringify(rogers);
    expect(all).not.toMatch(/confirm (your )?eligib|eligibility (is )?(not )?(yet )?confirmed|month 2|in month/i);
    expect(rogers.notes.join(" ")).not.toMatch(/sign-up credit/);
  });
  it("the same wording and totals appear in the email (text + HTML) and the combined quotation; Bell gets no credit", () => {
    const both = mkDoc("ON", "compare", { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } });
    expect(both.providers.map((p) => p.provider)).toEqual(["bell", "rogers"]);
    expect(both.providers[0].promotions).toEqual([]);
    const text = buildQuoteEmailText(both, "Test Agent").body;
    const html = buildQuoteEmailHtml(both, "Test Agent", { siteUrl: "https://example.test" });
    for (const out of [text, html]) {
      expect(out).toContain("CA$600.00 one-time bill credit applied to your bill");
      expect(out).toContain("$90.40");
      expect(out).toContain(QUOTE_DISCLAIMER);
      expect(out).not.toMatch(/confirm (your )?eligib/i);
    }
    expect(html).toContain("Rogers Business");
    expect(html).toContain("#DA291C");
    expect(both.disclaimer).toBe(QUOTE_DISCLAIMER); // general disclaimer retained for the PDF footer
    expect(text).toContain("Winsalot Corp.");
    expect(text).toContain("on behalf of Sarsh Solutions");
  });
  it("a Rogers quote with no internet plan, an expired or inactive promotion, or another province gets no credit", () => {
    expect(mkDoc("ON", "rogers", { rogers: {} }).providers[0].promotions).toEqual([]);
    expect(mkDoc("ON", "rogers", { rogers: { internetId: "rogers-1500-fttb" } }, [{ ...DEFAULT_PROMOTIONS[0], active: false }]).providers[0].promotions).toEqual([]);
    expect(mkDoc("ON", "rogers", { rogers: { internetId: "rogers-1500-fttb" } }, [{ ...DEFAULT_PROMOTIONS[0], expiresOn: "2026-12-01" }]).providers[0].promotions).toEqual([]);
  });
});
