import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "../telecom/catalogue";
import { DEFAULT_PARTNER_SETTINGS, type PartnerSettings } from "../telecom/partner";
import { BELL_DEFAULT_CONFIG } from "../telecom/partner-commission";
import { buildQuoteDocument, type QuoteDocument } from "../telecom/quote-document";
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
  addQuote(createdBy: string, doc = makeDoc(), id = `q${++this.n}`): QuoteRow {
    const q: QuoteRow = { id, ref: doc.ref, document: doc, status: "draft", createdBy, sentAt: null, emailId: null };
    this.quotes.set(id, q);
    return q;
  }
  async getQuote(id: string) { return this.quotes.get(id) ?? null; }
  async markQuoteSent(id: string, p: { sentAt: string; emailId: string }) { Object.assign(this.quotes.get(id)!, { status: "sent", sentAt: p.sentAt, emailId: p.emailId }); }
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
  async savePartnerSettings(s: { bell: string | null; rogers: string | null }) { this.settings.emailByProvider = { bell: s.bell, rogers: s.rogers }; }
  async confirmCommissionSale(a: { provider: string; referralId: string; confirmedOn: string }) { this.commissionSales.push(a); }
  async addPayment(a: unknown) { this.payments.push(a); }
  async saveCommissionConfig(c: unknown) { this.commissionConfig = c; }
  async cancelCommissionSale(a: unknown) { this.cancelled.push(a); }
  async audit(e: AuditEntry) { this.audits.push(e); }
}

const render = async () => Buffer.from("%PDF-test");

async function submitted(repo: MemRepo, provider: "bell" | "rogers" = "bell", who = agent) {
  const q = repo.addQuote(who.id);
  const r = await submitReferral({ repo, actor: who, quoteId: q.id, provider, now: NOW, consentGiven: true, phone: "" });
  if (!r.ok) throw new Error(r.error);
  return { q, id: r.id };
}

describe("emailQuote", () => {
  it("emails a real quote once, with PDF, request key, status and follow-up scheduled", async () => {
    const repo = new MemRepo(); const q = repo.addQuote(agent.id);
    const sent: { to: string; requestKey: string; filename: string }[] = [];
    const res = await emailQuote({ repo, actor: agent, quoteId: q.id, now: NOW, render, send: async (m) => { sent.push(m); return { emailId: "em1" }; } });
    expect(res).toEqual({ ok: true, emailId: "em1" });
    expect(sent).toEqual([expect.objectContaining({ to: "pat@test-bakery.invalid", requestKey: `telecom-quote-${q.id}` })]);
    expect(repo.quotes.get(q.id)).toMatchObject({ status: "sent", emailId: "em1" });
    expect(repo.audits.at(-1)).toMatchObject({ action: "emailed", entityType: "quote" });
    // second attempt (double click / second tab) is refused without sending
    const again = await emailQuote({ repo, actor: agent, quoteId: q.id, now: NOW, render, send: async () => { throw new Error("must not send"); } });
    expect(again.ok).toBe(false);
  });
  it("never emails a preview quote, an incomplete customer, or someone else's quote", async () => {
    const repo = new MemRepo();
    const send = async () => { throw new Error("must not send"); };
    const preview = repo.addQuote(agent.id, makeDoc({ isPreview: true, previewReason: "Taxes unconfirmed" }));
    expect((await emailQuote({ repo, actor: agent, quoteId: preview.id, now: NOW, render, send })).ok).toBe(false);
    const noEmail = repo.addQuote(agent.id, makeDoc({ customer: { ...makeDoc().customer, email: "" } }));
    expect((await emailQuote({ repo, actor: agent, quoteId: noEmail.id, now: NOW, render, send })).ok).toBe(false);
    const mine = repo.addQuote(agent.id);
    expect((await emailQuote({ repo, actor: otherAgent, quoteId: mine.id, now: NOW, render, send })).ok).toBe(false);
  });
  it("a provider/email failure leaves the quote as a draft", async () => {
    const repo = new MemRepo(); const q = repo.addQuote(agent.id);
    const res = await emailQuote({ repo, actor: agent, quoteId: q.id, now: NOW, render, send: async () => ({ emailId: "", error: "boom" }) });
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
    expect(repo.settings.emailByProvider).toEqual({ bell: "x@sarshsolutions.ca", rogers: null });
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
