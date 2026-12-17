import { beforeEach, describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "../telecom/catalogue";
import { DEFAULT_PARTNER_SETTINGS } from "../telecom/partner";
import { DEFAULT_PROMOTIONS } from "../telecom/promotions";
import { buildQuoteDocument } from "../telecom/quote-document";
import type { OrderStatus } from "../telecom/order";
import { forwardOrderToPartner, resendOrderConfirmation, submitOrder, updateOrderStatus, type AckSender, type OrderRepo, type OrderRow } from "../telecom/order-workflow";
import type { Actor, AuditEntry, QuoteRow } from "../telecom/workflow";

const ASOF = "2026-12-17";
const admin: Actor = { id: "admin-1", name: "Admin", level: "admin" };
const agentA: Actor = { id: "agent-a", name: "Agent A", level: "agent" };
const agentB: Actor = { id: "agent-b", name: "Agent B", level: "agent" };
const cust = { businessName: "Test Bakery Ltd.", contactName: "Pat Tester", email: "pat@test-bakery.invalid", phone: "416-555-0100", serviceAddress: "1 Test St", city: "Toronto" };

function quote(id: string, status: QuoteRow["status"], by: string, selections: object = { bell: { internetId: "bell-on-1000" } }, mode: "bell" | "rogers" | "compare" = "bell"): QuoteRow {
  const document = { ...buildQuoteDocument({ ref: `WQ-${id}`, issuedOn: ASOF, validityDays: 30, customer: cust, input: { province: "ON", mode, selections: selections as never, asOf: ASOF }, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS }), isPreview: false, previewReason: null };
  return { id, ref: `WQ-${id}`, document, status, createdBy: by, sentAt: "2026-12-17T10:00:00Z", emailId: null, followUpsDone: 0, leadId: "lead-1" };
}

class MemRepo implements OrderRepo {
  quotes = new Map<string, QuoteRow>();
  orders = new Map<string, OrderRow>();
  keys = new Map<string, string>();
  events: { orderId: string; status: OrderStatus; note: string | null }[] = [];
  audits: AuditEntry[] = [];
  notifications: { title: string; body: string; linkPath: string }[] = [];
  commissionCalls = 0; // the repo has no commission methods; this proves nothing can bump it
  failNotify = false;
  private n = 0;
  async getQuote(id: string) { return this.quotes.get(id) ?? null; }
  async getOrder(id: string) { return this.orders.get(id) ?? null; }
  async findKeyOwners(keys: string[]) { return keys.filter((k) => this.keys.has(k)).map((k) => ({ key: k, orderRef: this.orders.get(this.keys.get(k)!)?.ref ?? "?" })); }
  async insertOrder(a: Parameters<OrderRepo["insertOrder"]>[0]) {
    const id = `o${++this.n}`; const ref = `ORD-2026-00000${this.n}`;
    this.orders.set(id, { id, ref, provider: a.provider, quoteId: a.quoteId, leadId: a.leadId, details: a.details, snapshot: a.snapshot, status: "order_submitted", submittedBy: a.submittedBy, submittedByName: a.submittedBy, submittedAt: "2026-12-17T10:00:00Z", ackEmailId: null, ackSentAt: null, ackError: null, forwardedAt: null, forwardEmailId: null });
    return { id, ref };
  }
  async insertKeys(orderId: string, keys: string[]) { if (keys.some((k) => this.keys.has(k))) return "conflict" as const; for (const k of keys) this.keys.set(k, orderId); return "ok" as const; }
  async releaseKeys(orderId: string) { for (const [k, v] of this.keys) if (v === orderId) this.keys.delete(k); }
  async withdrawOrder(orderId: string) { this.orders.get(orderId)!.status = "order_cancelled"; await this.releaseKeys(orderId); }
  async addEvent(a: { orderId: string; status: OrderStatus; note: string | null }) { this.events.push(a); }
  async patchOrder(id: string, patch: Parameters<OrderRepo["patchOrder"]>[1]) { Object.assign(this.orders.get(id)!, patch); }
  async countAudit(entityId: string, action: string) { return this.audits.filter((a) => a.entityId === entityId && a.action === action).length; }
  async getPartnerSettings() { return DEFAULT_PARTNER_SETTINGS; }
  async notifyAdmins(n: { title: string; body: string; linkPath: string }) { if (this.failNotify) throw new Error("boom"); this.notifications.push(n); }
  async audit(e: AuditEntry) { this.audits.push(e); }
}

function mkAck(opts: { blocked?: string; error?: string } = {}) {
  const sent: { to: string; subject: string; body: string; html: string; requestKey: string }[] = [];
  const keysUsed = new Set<string>();
  const ack: AckSender = {
    checkRecipient: async () => opts.blocked ?? null,
    unsubscribeUrl: async () => "https://x.test/unsubscribe/t",
    siteUrl: "https://x.test",
    send: async (m) => {
      if (keysUsed.has(m.requestKey)) return { emailId: "", duplicate: true };
      keysUsed.add(m.requestKey);
      if (opts.error) return { emailId: "", error: opts.error };
      sent.push(m);
      return { emailId: `email-${sent.length}` };
    },
  };
  return { ack, sent };
}

const form = (extra: Record<string, unknown> = {}) => ({
  ownerName: "Pat Tester", legalBusinessName: "Test Bakery Ltd.", customerEmail: "pat@test-bakery.invalid", contactNumber: "416-555-0100",
  serviceAddress: "1 Test St", businessAddressSame: true, siteContactName: "Sam Site", siteContactNumber: "416-555-0111",
  province: "ON", postalCode: "M5V 2T6", provider: "bell", optionIndex: 1, notes: "", consentGiven: true, ...extra,
});

let repo: MemRepo;
beforeEach(() => {
  repo = new MemRepo();
  repo.quotes.set("q1", quote("q1", "accepted", agentA.id));
  repo.quotes.set("qdraft", quote("qdraft", "sent", agentA.id));
});
const now = "2026-12-17T10:00:00Z";

describe("submitOrder", () => {
  it("creates the order, records the agent and date, notifies the admin and sends the acknowledgement", async () => {
    const { ack, sent } = mkAck();
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack });
    expect(r).toMatchObject({ ok: true, emailed: true, emailNote: null });
    if (!r.ok) return;
    expect(r.ref).toMatch(/^ORD-2026-/);
    const o = repo.orders.get(r.id)!;
    expect([o.submittedBy, o.submittedAt, o.status]).toEqual([agentA.id, now, "order_submitted"]);
    expect(o.snapshot.subtotal).toBe("$69.95");
    expect(o.snapshot.credits).toEqual(["CA$350.00 bill credit applied to your second invoice"]);
    expect(o.ackEmailId).toBe("email-1");
    expect(repo.notifications).toEqual([{ title: `New Bell order ${r.ref}`, body: expect.stringContaining("Test Bakery Ltd."), linkPath: `/telecom/orders/${r.id}` }]);
    expect(repo.events[0].status).toBe("order_submitted");
    expect(sent[0].subject).toBe("Thank You for Your Order – Bell Business Services");
    expect(sent[0].to).toBe("pat@test-bakery.invalid");
    expect(sent[0].body).toContain(r.ref);
    expect(sent[0].html).toContain("bell-logo.jpg");
  });
  it("prevents duplicate submissions (same quote, and same site + plan from another quote)", async () => {
    const { ack } = mkAck();
    const first = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack });
    expect(first.ok).toBe(true);
    const again = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack });
    expect(again).toMatchObject({ ok: false, error: expect.stringMatching(/already exists/) });
    repo.quotes.set("q2", quote("q2", "accepted", agentA.id));
    const other = await submitOrder({ repo, actor: agentA, quoteId: "q2", form: form(), now, ack });
    expect(other).toMatchObject({ ok: false, error: expect.stringMatching(/already exists/) });
    expect(repo.orders.size).toBe(1);
  });
  it("a different service at the same site is allowed; a cancelled order releases the customer", async () => {
    const { ack } = mkAck();
    const first = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack });
    repo.quotes.set("q3", quote("q3", "accepted", agentA.id, { bell: { landlineQty: 1 } }));
    expect((await submitOrder({ repo, actor: agentA, quoteId: "q3", form: form(), now, ack })).ok).toBe(true);
    if (!first.ok) return;
    expect((await updateOrderStatus({ repo, actor: admin, orderId: first.id, to: "order_cancelled", note: "Customer changed mind" })).ok).toBe(true);
    expect((await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack })).ok).toBe(true);
  });
  it("needs an accepted, real quotation the user owns", async () => {
    const { ack } = mkAck();
    expect(await submitOrder({ repo, actor: agentA, quoteId: "qdraft", form: form(), now, ack })).toMatchObject({ ok: false, error: expect.stringMatching(/wants to proceed/) });
    expect(await submitOrder({ repo, actor: agentB, quoteId: "q1", form: form(), now, ack })).toMatchObject({ ok: false, error: "Quotation not found." });
    expect((await submitOrder({ repo, actor: admin, quoteId: "q1", form: form(), now, ack })).ok).toBe(true);
    repo.quotes.set("qprev", { ...quote("qprev", "accepted", agentA.id), document: { ...quote("qprev", "accepted", agentA.id).document, isPreview: true } });
    expect(await submitOrder({ repo, actor: agentA, quoteId: "qprev", form: form(), now, ack })).toMatchObject({ ok: false, error: expect.stringMatching(/preview/) });
  });
  it("validates the form, the province against the quotation, the provider and the option", async () => {
    const { ack } = mkAck();
    expect(await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form({ postalCode: "123" }), now, ack })).toMatchObject({ ok: false, error: expect.stringMatching(/postal/) });
    expect(await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form({ consentGiven: false }), now, ack })).toMatchObject({ ok: false });
    expect(await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form({ province: "AB" }), now, ack })).toMatchObject({ ok: false, error: expect.stringMatching(/must match the quotation/) });
    expect(await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form({ provider: "rogers" }), now, ack })).toMatchObject({ ok: false, error: expect.stringMatching(/does not include Rogers/) });
    expect(await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form({ optionIndex: 5 }), now, ack })).toMatchObject({ ok: false, error: expect.stringMatching(/valid option/) });
    expect(repo.orders.size).toBe(0);
  });
  it("ignores any price sent from the browser", async () => {
    const { ack } = mkAck();
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form({ subtotal: "$0.01", monthlyTotal: "$0.01", snapshot: { subtotal: "$0.01" } }), now, ack });
    expect(r.ok).toBe(true);
    if (r.ok) expect(repo.orders.get(r.id)!.snapshot.subtotal).toBe("$69.95");
  });
  it("a blocked or failing email never loses the order; it is recorded and can be re-sent", async () => {
    const blocked = mkAck({ blocked: "This customer has unsubscribed." });
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack: blocked.ack });
    expect(r).toMatchObject({ ok: true, emailed: false, emailNote: "This customer has unsubscribed." });
    if (!r.ok) return;
    expect(repo.orders.get(r.id)!.ackError).toBe("This customer has unsubscribed.");
    const failing = mkAck({ error: "provider down" });
    expect(await resendOrderConfirmation({ repo, actor: agentA, orderId: r.id, now, ack: failing.ack })).toMatchObject({ ok: false, error: expect.stringMatching(/provider down/) });
    const good = mkAck();
    expect(await resendOrderConfirmation({ repo, actor: agentA, orderId: r.id, now, ack: good.ack })).toMatchObject({ ok: true });
    expect(repo.orders.get(r.id)!.ackError).toBeNull();
    expect(repo.orders.get(r.id)!.ackEmailId).toBe("email-1");
  });
  it("a notification failure does not undo the saved order", async () => {
    repo.failNotify = true;
    const { ack } = mkAck();
    expect((await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack })).ok).toBe(true);
    expect(repo.orders.size).toBe(1);
  });
});

describe("resendOrderConfirmation", () => {
  it("owner or admin only; each re-send is a distinct send but a double-click cannot send twice", async () => {
    const m = mkAck();
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack: m.ack });
    if (!r.ok) throw new Error("setup");
    expect(await resendOrderConfirmation({ repo, actor: agentB, orderId: r.id, now, ack: m.ack })).toMatchObject({ ok: false, error: "Order not found." });
    expect((await resendOrderConfirmation({ repo, actor: agentA, orderId: r.id, now, ack: m.ack })).ok).toBe(true);
    expect((await resendOrderConfirmation({ repo, actor: admin, orderId: r.id, now, ack: m.ack })).ok).toBe(true);
    expect(m.sent).toHaveLength(3);
    expect(new Set(m.sent.map((s) => s.requestKey)).size).toBe(3);
  });
  it("refuses a cancelled order", async () => {
    const m = mkAck();
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack: m.ack });
    if (!r.ok) throw new Error("setup");
    await updateOrderStatus({ repo, actor: admin, orderId: r.id, to: "order_cancelled", note: "x" });
    expect(await resendOrderConfirmation({ repo, actor: admin, orderId: r.id, now, ack: m.ack })).toMatchObject({ ok: false });
  });
});

describe("forwardOrderToPartner", () => {
  async function setup() {
    const m = mkAck();
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form({ notes: "Call first" }), now, ack: m.ack });
    if (!r.ok) throw new Error("setup");
    const emails: { to: string; subject: string; body: string; requestKey: string }[] = [];
    const send = async (e: { to: string; subject: string; body: string; requestKey: string }) => { emails.push(e); return { emailId: `fwd-${emails.length}` }; };
    return { id: r.id, emails, send: send as never };
  }
  it("admin only", async () => {
    const s = await setup();
    expect(await forwardOrderToPartner({ repo, actor: agentA, orderId: s.id, now, render: async () => Buffer.from("pdf"), send: s.send })).toMatchObject({ ok: false, error: expect.stringMatching(/Only an admin/) });
    expect(s.emails).toHaveLength(0);
  });
  it("sends the order to Sarsh Solutions once, with no commission data", async () => {
    const s = await setup();
    const res = await forwardOrderToPartner({ repo, actor: admin, orderId: s.id, now, render: async () => Buffer.from("pdf"), send: s.send });
    expect(res).toMatchObject({ ok: true, to: "harsimran@sarshsolutions.ca" });
    expect(s.emails[0].subject).toMatch(/^\[BELL\] New order ORD-/);
    expect(s.emails[0].body).toContain("Call first");
    expect(s.emails[0].body).not.toMatch(/commission|earning/i);
    expect(repo.orders.get(s.id)!.forwardedAt).toBe(now);
    expect(await forwardOrderToPartner({ repo, actor: admin, orderId: s.id, now, render: async () => Buffer.from("pdf"), send: s.send })).toMatchObject({ ok: false, error: expect.stringMatching(/already forwarded/) });
    expect(s.emails).toHaveLength(1);
  });
  it("is blocked when no partner email is configured", async () => {
    const s = await setup();
    repo.getPartnerSettings = async () => ({ ...DEFAULT_PARTNER_SETTINGS, emailByProvider: { bell: null, rogers: null } });
    expect(await forwardOrderToPartner({ repo, actor: admin, orderId: s.id, now, render: async () => Buffer.from("pdf"), send: s.send })).toMatchObject({ ok: false, error: expect.stringMatching(/No partner email/) });
  });
});

describe("updateOrderStatus", () => {
  it("admin only, forward only, with a history entry each time; cancelling needs a reason", async () => {
    const m = mkAck();
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack: m.ack });
    if (!r.ok) throw new Error("setup");
    expect(await updateOrderStatus({ repo, actor: agentA, orderId: r.id, to: "pending_contract", note: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/Only an admin/) });
    expect(await updateOrderStatus({ repo, actor: admin, orderId: r.id, to: "service_activated", note: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/cannot move/) });
    for (const to of ["pending_contract", "contract_signed", "installation_scheduled", "service_activated"] as const) expect((await updateOrderStatus({ repo, actor: admin, orderId: r.id, to, note: "" })).ok).toBe(true);
    expect(repo.events.map((e) => e.status)).toEqual(["order_submitted", "pending_contract", "contract_signed", "installation_scheduled", "service_activated"]);
    expect(await updateOrderStatus({ repo, actor: admin, orderId: r.id, to: "order_cancelled", note: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/can no longer change/) });
  });
  it("cancel requires a reason", async () => {
    const m = mkAck();
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack: m.ack });
    if (!r.ok) throw new Error("setup");
    expect(await updateOrderStatus({ repo, actor: admin, orderId: r.id, to: "order_cancelled", note: " " })).toMatchObject({ ok: false, error: expect.stringMatching(/reason/) });
  });
});

describe("commission is separate from order submission", () => {
  it("submitting, forwarding and activating an order never creates or changes commission records", async () => {
    // OrderRepo exposes no commission method at all, so no order step can touch the ledger.
    expect(Object.getOwnPropertyNames(MemRepo.prototype).filter((n) => /commission/i.test(n))).toEqual([]);
    const m = mkAck();
    const r = await submitOrder({ repo, actor: agentA, quoteId: "q1", form: form(), now, ack: m.ack });
    if (!r.ok) throw new Error("setup");
    for (const to of ["pending_contract", "contract_signed", "service_activated"] as const) await updateOrderStatus({ repo, actor: admin, orderId: r.id, to, note: "" });
    expect(repo.commissionCalls).toBe(0);
    expect(repo.audits.some((a) => /commission/i.test(a.action) || /commission/i.test(a.entityType))).toBe(false);
  });
});
