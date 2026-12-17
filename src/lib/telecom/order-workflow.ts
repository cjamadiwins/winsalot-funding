// Telecom order workflows (submit, confirmation email, resend, forward to the
// partner, status tracking). Pure orchestration: the database and every email
// go through an INJECTED repo / sender, so the flow is tested end to end with
// an in-memory repo and nothing real is ever sent from a test.
//
// Rules enforced here (not only in the UI):
//  - an agent may submit and resend for their OWN orders; an admin for any;
//  - only an admin forwards to the partner or changes the tracking status;
//  - an order needs a real quotation the customer ACCEPTED, complete details,
//    recorded consent, and may not duplicate a live order;
//  - commission is NEVER touched here: this repo interface has no commission
//    methods on purpose. Commission eligibility stays with the referral
//    milestones (recordMilestone) and the admin Commission Dashboard.
import type { ProviderKey } from "./catalogue";
import {
  buildOrderConfirmationHtml, buildOrderConfirmationText, buildOrderPartnerEmailText, canOrderTransition, cleanOrderForm, isFinalOrderStatus,
  orderDedupeKeys, providerLabel, snapshotFromQuote, validateOrderForm, ORDER_STATUS_LABELS,
  type OrderDetails, type OrderEmailData, type OrderFormInput, type OrderSnapshot, type OrderStatus,
} from "./order";
import { resolvePartnerRecipient, type PartnerSettings } from "./partner";
import type { QuoteDocument } from "./quote-document";
import type { Actor, AuditEntry, QuoteRow } from "./workflow";

export type OrderRow = {
  id: string; ref: string; provider: ProviderKey; quoteId: string; leadId: string | null;
  details: OrderDetails; snapshot: OrderSnapshot; status: OrderStatus;
  submittedBy: string; submittedByName: string; submittedAt: string;
  ackEmailId: string | null; ackSentAt: string | null; ackError: string | null;
  forwardedAt: string | null; forwardEmailId: string | null;
};

export interface OrderRepo {
  getQuote(id: string): Promise<QuoteRow | null>;
  getOrder(id: string): Promise<OrderRow | null>;
  findKeyOwners(keys: string[]): Promise<{ key: string; orderRef: string }[]>;
  insertOrder(a: { provider: ProviderKey; quoteId: string; leadId: string | null; customerEmail: string; details: OrderDetails; snapshot: OrderSnapshot; submittedBy: string }): Promise<{ id: string; ref: string }>;
  insertKeys(orderId: string, keys: string[]): Promise<"ok" | "conflict">;
  releaseKeys(orderId: string): Promise<void>;
  // Withdraws an order that lost a duplicate race (cancelled, keys released).
  withdrawOrder(orderId: string, reason: string): Promise<void>;
  addEvent(a: { orderId: string; status: OrderStatus; note: string | null; actorId: string; actorName: string }): Promise<void>;
  patchOrder(id: string, patch: Partial<{
    status: OrderStatus; ackEmailId: string; ackSentAt: string; ackError: string | null;
    forwardedAt: string; forwardedBy: string; forwardEmailId: string; cancelledReason: string;
  }>): Promise<void>;
  countAudit(entityId: string, action: string): Promise<number>;
  getPartnerSettings(): Promise<PartnerSettings>;
  notifyAdmins(n: { title: string; body: string; linkPath: string }): Promise<void>;
  audit(e: AuditEntry): Promise<void>;
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function canTouchOrder(actor: Actor, o: Pick<OrderRow, "submittedBy">): boolean {
  return actor.level === "admin" || o.submittedBy === actor.id;
}

export type AckSender = {
  // Existing consent controls (DNC + unsubscribe list). Returns a reason to BLOCK the send, or null.
  checkRecipient: (email: string) => Promise<string | null>;
  unsubscribeUrl: (email: string) => Promise<string | undefined>;
  siteUrl: string;
  send: (m: { to: string; toName: string; subject: string; body: string; html: string; requestKey: string }) => Promise<{ emailId: string; error?: string; duplicate?: boolean }>;
};

function emailData(o: Pick<OrderRow, "ref" | "provider" | "details" | "snapshot">): OrderEmailData {
  return {
    ref: o.ref, provider: o.provider, customerName: o.details.ownerName, legalBusinessName: o.details.legalBusinessName,
    serviceSummary: o.snapshot.serviceSummary,
    serviceAddress: `${o.details.serviceAddress}${o.details.unitOrFloor ? `, Unit/Floor ${o.details.unitOrFloor}` : ""}, ${o.details.province} ${o.details.postalCode}`,
  };
}

// Sends (or re-sends) the customer acknowledgement. Never throws: the order
// is already saved, so a blocked or failed email is recorded on the order and
// can be re-sent later by an authorised user.
async function sendAck(repo: OrderRepo, o: OrderRow, ack: AckSender, now: string, actor: Actor): Promise<Result<{ emailId: string }>> {
  const to = o.details.customerEmail.trim();
  // Every attempt (first send or re-send, successful or not) has its own
  // idempotency key, so a double-click can never send twice but a failed
  // attempt never blocks the retry.
  const attempt = await repo.countAudit(o.id, "confirmation_attempt");
  const requestKey = `telecom-order-ack-${o.id}-${attempt}`;
  await repo.audit({ actorId: actor.id, actorName: actor.name, entityType: "order", entityId: o.id, action: "confirmation_attempt", detail: { ref: o.ref, attempt } });
  const blocked = await ack.checkRecipient(to);
  if (blocked) {
    await repo.patchOrder(o.id, { ackError: blocked });
    return fail(blocked);
  }
  const unsubscribeUrl = await ack.unsubscribeUrl(to);
  const data = emailData(o);
  const { subject, body } = buildOrderConfirmationText(data, { unsubscribeUrl });
  const html = buildOrderConfirmationHtml(data, { siteUrl: ack.siteUrl, unsubscribeUrl });
  let res: { emailId: string; error?: string; duplicate?: boolean };
  try {
    res = await ack.send({ to, toName: o.details.ownerName, subject, body, html, requestKey });
  } catch (e) {
    res = { emailId: "", error: e instanceof Error ? e.message : "unknown error" };
  }
  if (res.duplicate) return fail("This confirmation email was already sent. It has not been sent again.");
  if (res.error || !res.emailId) {
    const msg = `The confirmation email could not be sent: ${res.error ?? "unknown error"}`;
    await repo.patchOrder(o.id, { ackError: msg });
    return fail(msg);
  }
  await repo.patchOrder(o.id, { ackEmailId: res.emailId, ackSentAt: now, ackError: null });
  return { ok: true, emailId: res.emailId };
}

// --------------------------------------------------------------- submit
export async function submitOrder(args: {
  repo: OrderRepo; actor: Actor; quoteId: string; form: Partial<Record<keyof OrderFormInput, unknown>>; now: string; ack: AckSender;
}): Promise<Result<{ id: string; ref: string; emailed: boolean; emailNote: string | null }>> {
  const q = await args.repo.getQuote(args.quoteId);
  if (!q || (args.actor.level !== "admin" && q.createdBy !== args.actor.id)) return fail("Quotation not found.");
  const doc: QuoteDocument = q.document;
  if (doc.isPreview) return fail("A preview quotation cannot be ordered. Issue a real quotation first.");
  // Conversion rule (same as referrals): only after the customer confirmed they want to proceed.
  if (q.status !== "accepted") return fail("Record that the customer wants to proceed (quotation accepted) before submitting an order.");
  const form = cleanOrderForm(args.form);
  if (!doc.providers.some((p) => p.provider === form.provider)) return fail(`This quotation does not include ${providerLabel(form.provider)} services.`);
  const problems = validateOrderForm(form);
  if (problems.length) return fail(problems[0]);
  if (form.province !== doc.province) return fail(`The province must match the quotation (${doc.province}). Create a revised quotation to change it.`);
  const snapshot = snapshotFromQuote(doc, form.provider, form.optionIndex);
  if (!snapshot) return fail("Choose a valid option from the quotation.");

  const keys = orderDedupeKeys({ provider: form.provider, quoteId: q.id, serviceAddress: form.serviceAddress, postalCode: form.postalCode, unitOrFloor: form.unitOrFloor, serviceSummary: snapshot.serviceSummary });
  const owners = await args.repo.findKeyOwners(keys);
  if (owners.length) return fail(`An order for this customer and service already exists (${owners[0].orderRef}). It has not been submitted again.`);

  const { consentGiven: _consent, optionIndex: _opt, ...rest } = form;
  void _consent; void _opt;
  const details: OrderDetails = { ...rest, consentRecordedAt: args.now };
  const row = await args.repo.insertOrder({ provider: form.provider, quoteId: q.id, leadId: q.leadId, customerEmail: form.customerEmail, details, snapshot, submittedBy: args.actor.id });
  if ((await args.repo.insertKeys(row.id, keys)) === "conflict") {
    await args.repo.withdrawOrder(row.id, "Duplicate order");
    return fail("An order for this customer was just submitted by someone else. This one was not created.");
  }
  await args.repo.addEvent({ orderId: row.id, status: "order_submitted", note: null, actorId: args.actor.id, actorName: args.actor.name });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "order", entityId: row.id, action: "submitted", detail: { ref: row.ref, provider: form.provider, quoteRef: q.ref } });
  await args.repo.notifyAdmins({
    title: `New ${providerLabel(form.provider)} order ${row.ref}`,
    body: `${args.actor.name} submitted an order for ${form.legalBusinessName} (${snapshot.serviceSummary}).`,
    linkPath: `/telecom/orders/${row.id}`,
  }).catch(() => undefined); // a notification failure must never undo a saved order

  const order: OrderRow = {
    id: row.id, ref: row.ref, provider: form.provider, quoteId: q.id, leadId: q.leadId, details, snapshot, status: "order_submitted",
    submittedBy: args.actor.id, submittedByName: args.actor.name, submittedAt: args.now, ackEmailId: null, ackSentAt: null, ackError: null, forwardedAt: null, forwardEmailId: null,
  };
  const mail = await sendAck(args.repo, order, args.ack, args.now, args.actor);
  if (mail.ok) await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "order", entityId: row.id, action: "confirmation_sent", detail: { ref: row.ref, emailId: mail.emailId } });
  return { ok: true, id: row.id, ref: row.ref, emailed: mail.ok, emailNote: mail.ok ? null : mail.error };
}

// ------------------------------------------------------------ resend ack
export async function resendOrderConfirmation(args: { repo: OrderRepo; actor: Actor; orderId: string; now: string; ack: AckSender }): Promise<Result<{ emailId: string }>> {
  const o = await args.repo.getOrder(args.orderId);
  if (!o || !canTouchOrder(args.actor, o)) return fail("Order not found.");
  if (o.status === "order_cancelled") return fail("A cancelled order's confirmation cannot be re-sent.");
  const res = await sendAck(args.repo, o, args.ack, args.now, args.actor);
  if (!res.ok) return res;
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "order", entityId: o.id, action: o.ackEmailId ? "confirmation_resent" : "confirmation_sent", detail: { ref: o.ref, emailId: res.emailId } });
  return res;
}

// ------------------------------------------------------- forward partner
export async function forwardOrderToPartner(args: {
  repo: OrderRepo; actor: Actor; orderId: string; now: string;
  render: (doc: QuoteDocument) => Promise<Buffer>;
  send: (m: { to: string; toName: string; subject: string; body: string; filename: string; pdf: Buffer; requestKey: string }) => Promise<{ emailId: string; error?: string; duplicate?: boolean }>;
}): Promise<Result<{ to: string }>> {
  if (args.actor.level !== "admin") return fail("Only an admin can forward an order to Sarsh Solutions.");
  const o = await args.repo.getOrder(args.orderId);
  if (!o) return fail("Order not found.");
  if (o.status === "order_cancelled") return fail("A cancelled order cannot be forwarded.");
  if (o.forwardedAt) return fail("This order was already forwarded to Sarsh Solutions.");
  const settings = await args.repo.getPartnerSettings();
  const to = resolvePartnerRecipient(settings, o.provider);
  if (!to) return fail(`No partner email is configured for ${providerLabel(o.provider)} orders.`);
  const q = await args.repo.getQuote(o.quoteId);
  if (!q) return fail("The order's quotation could not be found.");
  const pdf = await args.render(q.document);
  const { subject, body } = buildOrderPartnerEmailText({
    partnerName: `${settings.partnerTitle} ${settings.partnerName.split(" ").slice(-1)[0]}`.trim(), ref: o.ref, details: o.details, snapshot: o.snapshot,
    submittedAt: o.submittedAt, submittedBy: o.submittedByName, senderName: args.actor.name,
  });
  const res = await args.send({ to, toName: `${settings.partnerTitle} ${settings.partnerName}`, subject, body, filename: `winsalot-quotation-${q.ref}.pdf`, pdf, requestKey: `telecom-order-forward-${o.id}` });
  if (res.duplicate) return fail("This order was already emailed to Sarsh Solutions. It has not been sent again.");
  if (res.error || !res.emailId) return fail(`The email could not be sent: ${res.error ?? "unknown error"}`);
  await args.repo.patchOrder(o.id, { forwardedAt: args.now, forwardedBy: args.actor.id, forwardEmailId: res.emailId });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "order", entityId: o.id, action: "forwarded_to_partner", detail: { ref: o.ref, to, emailId: res.emailId } });
  return { ok: true, to };
}

// -------------------------------------------------------- status tracking
export async function updateOrderStatus(args: {
  repo: OrderRepo; actor: Actor; orderId: string; to: OrderStatus; note: string;
}): Promise<Result> {
  if (args.actor.level !== "admin") return fail("Only an admin can change an order's status.");
  const o = await args.repo.getOrder(args.orderId);
  if (!o) return fail("Order not found.");
  if (isFinalOrderStatus(o.status)) return fail(`This order is ${ORDER_STATUS_LABELS[o.status].toLowerCase()} and can no longer change.`);
  if (!canOrderTransition(o.status, args.to)) return fail(`An order cannot move from ${ORDER_STATUS_LABELS[o.status]} to ${ORDER_STATUS_LABELS[args.to]}.`);
  const note = args.note.trim().slice(0, 300);
  if (args.to === "order_cancelled" && !note) return fail("A reason is required to cancel an order.");
  await args.repo.patchOrder(o.id, { status: args.to, ...(args.to === "order_cancelled" ? { cancelledReason: note } : {}) });
  if (args.to === "order_cancelled") await args.repo.releaseKeys(o.id); // the customer can be ordered for again
  await args.repo.addEvent({ orderId: o.id, status: args.to, note: note || null, actorId: args.actor.id, actorName: args.actor.name });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "order", entityId: o.id, action: `status_${args.to}`, detail: { ref: o.ref, from: o.status } });
  return { ok: true };
}
