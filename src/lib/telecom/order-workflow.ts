// Telecom order workflows (submit, confirmation email, resend, forward to the
// partner, status tracking). Pure orchestration: the database and every email
// go through an INJECTED repo / sender, so the flow is tested end to end with
// an in-memory repo and nothing real is ever sent from a test.
//
// Rules enforced here (not only in the UI):
//  - an agent may submit and resend for their OWN orders; an admin for any;
//  - a successful submit sends THREE separate notifications, each tracked on its
//    own and each re-sendable if it failed: the customer acknowledgement, the
//    full order email to the partner (Sarsh Solutions) and the Winsalot
//    administrator notice. One failing never undoes the saved order or blocks
//    the others;
//  - a TEST order (admin only) never emails the partner and takes no duplicate
//    keys, so it can never reach Mr. Singh or block a real order;
//  - only an admin changes the tracking status;
//  - an order needs a real quotation the customer ACCEPTED, complete details,
//    recorded consent, and may not duplicate a live order;
//  - commission is NEVER touched here: this repo interface has no commission
//    methods on purpose. Commission eligibility stays with the referral
//    milestones (recordMilestone) and the admin Commission Dashboard.
import type { ProviderKey } from "./catalogue";
import {
  buildAdminNoticeText, buildOrderConfirmationHtml, buildOrderConfirmationText, buildOrderPartnerEmailHtml, buildOrderPartnerEmailText,
  canOrderTransition, canResendEmail, cleanOrderForm, serviceLabel, emailDeliveryLabel, isFinalOrderStatus, orderDedupeKeys, providerLabel, snapshotFromQuote, validateOrderForm, ORDER_STATUS_LABELS,
  type OrderDetails, type OrderEmailData, type OrderFormInput, type OrderSnapshot, type OrderStatus,
} from "./order";
import { resolvePartnerRecipient, type PartnerSettings } from "./partner";
import type { QuoteDocument } from "./quote-document";
import type { Actor, AuditEntry, QuoteRow } from "./workflow";

export type OrderRow = {
  id: string; ref: string; provider: ProviderKey; quoteId: string; leadId: string | null;
  details: OrderDetails; snapshot: OrderSnapshot; status: OrderStatus;
  submittedBy: string; submittedByName: string; submittedAt: string;
  isTest: boolean;
  ackEmailId: string | null; ackSentAt: string | null; ackError: string | null;
  forwardedAt: string | null; forwardEmailId: string | null; forwardError: string | null;
  adminNotifiedAt: string | null; adminNotifyEmailId: string | null; adminNotifyError: string | null;
};

export interface OrderRepo {
  getQuote(id: string): Promise<QuoteRow | null>;
  getOrder(id: string): Promise<OrderRow | null>;
  findKeyOwners(keys: string[]): Promise<{ key: string; orderRef: string }[]>;
  insertOrder(a: { provider: ProviderKey; quoteId: string; leadId: string | null; customerEmail: string; details: OrderDetails; snapshot: OrderSnapshot; submittedBy: string; isTest: boolean }): Promise<{ id: string; ref: string }>;
  insertKeys(orderId: string, keys: string[]): Promise<"ok" | "conflict">;
  releaseKeys(orderId: string): Promise<void>;
  // Withdraws an order that lost a duplicate race (cancelled, keys released).
  withdrawOrder(orderId: string, reason: string): Promise<void>;
  addEvent(a: { orderId: string; status: OrderStatus; note: string | null; actorId: string; actorName: string }): Promise<void>;
  patchOrder(id: string, patch: Partial<{
    status: OrderStatus; ackEmailId: string; ackSentAt: string; ackError: string | null;
    forwardedAt: string; forwardedBy: string; forwardEmailId: string; forwardError: string | null; cancelledReason: string;
    adminNotifiedAt: string; adminNotifyEmailId: string; adminNotifyError: string | null;
  }>): Promise<void>;
  // Delivery state of a logged email (existing email log), for the resend rules.
  getEmailStatus(emailId: string): Promise<{ status?: string | null; delivered_at?: string | null; opened_at?: string | null } | null>;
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

export type PartnerSender = {
  siteUrl: string;
  render: (doc: QuoteDocument) => Promise<Buffer>;
  send: (m: { to: string; toName: string; subject: string; body: string; html: string; filename: string; pdf: Buffer; requestKey: string }) => Promise<{ emailId: string; error?: string; duplicate?: boolean }>;
};

// Emails the Winsalot administrators (one tracked email id is kept on the order).
export type AdminSender = {
  siteUrl: string;
  send: (m: { subject: string; body: string; requestKey: string }) => Promise<{ emailId: string; error?: string; duplicate?: boolean }>;
};

function emailData(o: Pick<OrderRow, "ref" | "provider" | "details" | "snapshot">): OrderEmailData {
  return {
    ref: o.ref, provider: o.provider, customerName: o.details.ownerName, legalBusinessName: o.details.legalBusinessName,
    serviceSummary: o.snapshot.serviceSummary, residential: o.snapshot.residential,
    serviceAddress: `${o.details.serviceAddress}${o.details.unitOrFloor ? `, Unit/Floor ${o.details.unitOrFloor}` : ""}, ${o.details.province} ${o.details.postalCode}`,
  };
}

const TEST_PREFIX = "[TEST] ";
const errText = (e: unknown): string => (e instanceof Error ? e.message : "unknown error");

// Every attempt (first send or re-send, successful or not) has its own
// idempotency key, so a double-click can never send twice but a failed
// attempt never blocks the retry.
async function attemptKey(repo: OrderRepo, o: OrderRow, kind: "confirmation" | "partner" | "admin", actor: Actor): Promise<string> {
  const action = `${kind}_attempt`;
  const attempt = await repo.countAudit(o.id, action);
  await repo.audit({ actorId: actor.id, actorName: actor.name, entityType: "order", entityId: o.id, action, detail: { ref: o.ref, attempt } });
  return `telecom-order-${kind === "confirmation" ? "ack" : kind}-${o.id}-${attempt}`;
}

// 1) Customer acknowledgement. Never throws: the order is already saved, so a
// blocked or failed email is recorded on the order and can be re-sent later.
async function sendAck(repo: OrderRepo, o: OrderRow, ack: AckSender, now: string, actor: Actor): Promise<Result<{ emailId: string }>> {
  const to = o.details.customerEmail.trim();
  const requestKey = await attemptKey(repo, o, "confirmation", actor);
  const blocked = await ack.checkRecipient(to);
  if (blocked) {
    await repo.patchOrder(o.id, { ackError: blocked });
    return fail(blocked);
  }
  const unsubscribeUrl = await ack.unsubscribeUrl(to);
  const data = emailData(o);
  const built = buildOrderConfirmationText(data, { unsubscribeUrl });
  const subject = o.isTest ? TEST_PREFIX + built.subject : built.subject;
  const html = buildOrderConfirmationHtml(data, { siteUrl: ack.siteUrl, unsubscribeUrl });
  let res: { emailId: string; error?: string; duplicate?: boolean };
  try {
    res = await ack.send({ to, toName: o.details.ownerName, subject, body: built.body, html, requestKey });
  } catch (e) {
    res = { emailId: "", error: errText(e) };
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

// 2) The complete order email to the partner (Sarsh Solutions / Mr. Singh), at
// his existing configured address, with the quotation PDF. A TEST order can
// never reach this send.
async function sendPartner(repo: OrderRepo, o: OrderRow, partner: PartnerSender, now: string, actor: Actor): Promise<Result<{ to: string }>> {
  if (o.isTest) return fail("This is a test order. Nothing is sent to Sarsh Solutions.");
  const settings = await repo.getPartnerSettings();
  const to = resolvePartnerRecipient(settings, o.provider);
  if (!to) {
    const msg = `No partner email is configured for ${providerLabel(o.provider)} orders.`;
    await repo.patchOrder(o.id, { forwardError: msg });
    return fail(msg);
  }
  const q = await repo.getQuote(o.quoteId);
  if (!q) {
    const msg = "The order's quotation could not be found.";
    await repo.patchOrder(o.id, { forwardError: msg });
    return fail(msg);
  }
  const requestKey = await attemptKey(repo, o, "partner", actor);
  let res: { emailId: string; error?: string; duplicate?: boolean };
  try {
    const pdf = await partner.render(q.document);
    const input = {
      partnerName: `${settings.partnerTitle} ${settings.partnerName.split(" ").slice(-1)[0]}`.trim(), ref: o.ref, details: o.details, snapshot: o.snapshot,
      submittedAt: o.submittedAt, submittedBy: o.submittedByName,
    };
    const { subject, body } = buildOrderPartnerEmailText(input);
    res = await partner.send({ to, toName: `${settings.partnerTitle} ${settings.partnerName}`, subject, body, html: buildOrderPartnerEmailHtml(input, { siteUrl: partner.siteUrl }), filename: `winsalot-quotation-${q.ref}.pdf`, pdf, requestKey });
  } catch (e) {
    res = { emailId: "", error: errText(e) };
  }
  if (res.duplicate) return fail("This order email was already sent to Sarsh Solutions. It has not been sent again.");
  if (res.error || !res.emailId) {
    const msg = `The email to Sarsh Solutions could not be sent: ${res.error ?? "unknown error"}`;
    await repo.patchOrder(o.id, { forwardError: msg });
    return fail(msg);
  }
  await repo.patchOrder(o.id, { forwardedAt: now, forwardedBy: actor.id, forwardEmailId: res.emailId, forwardError: null });
  await repo.audit({ actorId: actor.id, actorName: actor.name, entityType: "order", entityId: o.id, action: "forwarded_to_partner", detail: { ref: o.ref, to, emailId: res.emailId } });
  return { ok: true, to };
}

// 3) Administrator notice for Winsalot Corp. (the in-app bell notification is
// created separately at submit). Internal: order facts and the delivery state of
// the other two emails; no commission data.
async function sendAdminNotice(repo: OrderRepo, o: OrderRow, admin: AdminSender, now: string, actor: Actor): Promise<Result<{ emailId: string }>> {
  const requestKey = await attemptKey(repo, o, "admin", actor);
  const { subject, body } = buildAdminNoticeText({
    ref: o.ref, provider: o.provider, details: o.details, snapshot: o.snapshot, submittedBy: o.submittedByName, submittedAt: o.submittedAt, isTest: o.isTest,
    link: `${admin.siteUrl.replace(/\/$/, "")}/telecom/orders/${o.id}`,
    customerEmailState: o.ackEmailId ? "Sent" : o.ackError ? "Not sent - see the order page" : "Not sent",
    partnerEmailState: o.isTest ? "Not sent (test order)" : o.forwardedAt ? "Sent" : o.forwardError ? "Not sent - see the order page" : "Not sent",
  });
  let res: { emailId: string; error?: string; duplicate?: boolean };
  try {
    res = await admin.send({ subject, body, requestKey });
  } catch (e) {
    res = { emailId: "", error: errText(e) };
  }
  if (res.duplicate) return fail("This administrator notice was already sent. It has not been sent again.");
  if (res.error || !res.emailId) {
    const msg = `The administrator email could not be sent: ${res.error ?? "unknown error"}`;
    await repo.patchOrder(o.id, { adminNotifyError: msg });
    return fail(msg);
  }
  await repo.patchOrder(o.id, { adminNotifiedAt: now, adminNotifyEmailId: res.emailId, adminNotifyError: null });
  return { ok: true, emailId: res.emailId };
}

export type SubmitOutcome = {
  id: string; ref: string; isTest: boolean;
  emailed: boolean; emailNote: string | null; // customer acknowledgement
  partnerSent: boolean; partnerNote: string | null; // Sarsh Solutions
  adminNotified: boolean; adminNote: string | null; // Winsalot administrators
};

// --------------------------------------------------------------- submit
export async function submitOrder(args: {
  repo: OrderRepo; actor: Actor; quoteId: string; form: Partial<Record<keyof OrderFormInput, unknown>>; now: string;
  ack: AckSender; partner?: PartnerSender; admin?: AdminSender; testMode?: boolean;
}): Promise<Result<SubmitOutcome>> {
  const isTest = args.testMode === true;
  if (isTest && args.actor.level !== "admin") return fail("Only an admin can submit a test order.");
  const q = await args.repo.getQuote(args.quoteId);
  if (!q || (args.actor.level !== "admin" && q.createdBy !== args.actor.id)) return fail("Quotation not found.");
  const doc: QuoteDocument = q.document;
  if (doc.isPreview) return fail("A preview quotation cannot be ordered. Issue a real quotation first.");
  // Conversion rule (same as referrals): only after the customer confirmed they want to proceed.
  if (q.status !== "accepted") return fail("Record that the customer wants to proceed (quotation accepted) before submitting an order.");
  const form = cleanOrderForm(args.form);
  if (!doc.providers.some((p) => p.provider === form.provider)) return fail(`This quotation does not include ${providerLabel(form.provider)} services.`);
  const snapshot = snapshotFromQuote(doc, form.provider, form.optionIndex);
  if (!snapshot) return fail("Choose a valid option from the quotation.");
  // Residential is read from the frozen quotation, never from the form.
  const problems = validateOrderForm(form, snapshot.residential === true);
  if (problems.length) return fail(problems[0]);
  if (form.province !== doc.province) return fail(`The province must match the quotation (${doc.province}). Create a revised quotation to change it.`);

  // A test order takes no duplicate keys: it can never block a real order.
  const keys = isTest ? [] : orderDedupeKeys({ provider: form.provider, quoteId: q.id, serviceAddress: form.serviceAddress, postalCode: form.postalCode, unitOrFloor: form.unitOrFloor, serviceSummary: snapshot.serviceSummary });
  const owners = keys.length ? await args.repo.findKeyOwners(keys) : [];
  if (owners.length) return fail(`An order for this customer and service already exists (${owners[0].orderRef}). It has not been submitted again.`);

  const { consentGiven: _consent, optionIndex: _opt, ...rest } = form;
  void _consent; void _opt;
  const details: OrderDetails = { ...rest, consentRecordedAt: args.now };
  const row = await args.repo.insertOrder({ provider: form.provider, quoteId: q.id, leadId: q.leadId, customerEmail: form.customerEmail, details, snapshot, submittedBy: args.actor.id, isTest });
  if (keys.length && (await args.repo.insertKeys(row.id, keys)) === "conflict") {
    await args.repo.withdrawOrder(row.id, "Duplicate order");
    return fail("An order for this customer was just submitted by someone else. This one was not created.");
  }
  await args.repo.addEvent({ orderId: row.id, status: "order_submitted", note: isTest ? "Test order" : null, actorId: args.actor.id, actorName: args.actor.name });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "order", entityId: row.id, action: "submitted", detail: { ref: row.ref, provider: form.provider, quoteRef: q.ref, test: isTest } });
  await args.repo.notifyAdmins({
    title: `${isTest ? "TEST " : ""}New ${serviceLabel(form.provider, snapshot.residential)} order ${row.ref}`,
    body: `${args.actor.name} submitted an order for ${form.legalBusinessName.trim() || form.ownerName} (${snapshot.serviceSummary}).`,
    linkPath: `/telecom/orders/${row.id}`,
  }).catch(() => undefined); // a notification failure must never undo a saved order

  let order: OrderRow = {
    id: row.id, ref: row.ref, provider: form.provider, quoteId: q.id, leadId: q.leadId, details, snapshot, status: "order_submitted", isTest,
    submittedBy: args.actor.id, submittedByName: args.actor.name, submittedAt: args.now, ackEmailId: null, ackSentAt: null, ackError: null,
    forwardedAt: null, forwardEmailId: null, forwardError: null, adminNotifiedAt: null, adminNotifyEmailId: null, adminNotifyError: null,
  };
  const out: SubmitOutcome = { id: row.id, ref: row.ref, isTest, emailed: false, emailNote: null, partnerSent: false, partnerNote: null, adminNotified: false, adminNote: null };

  // Three independent notifications; each is attempted whatever the others do.
  const mail = await sendAck(args.repo, order, args.ack, args.now, args.actor);
  out.emailed = mail.ok; out.emailNote = mail.ok ? null : mail.error;
  if (mail.ok) {
    order = { ...order, ackEmailId: mail.emailId, ackSentAt: args.now };
    await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "order", entityId: row.id, action: "confirmation_sent", detail: { ref: row.ref, emailId: mail.emailId } });
  } else order = { ...order, ackError: mail.error };

  if (isTest) out.partnerNote = "Test order: nothing was sent to Sarsh Solutions.";
  else if (!args.partner) out.partnerNote = "Partner email is not configured for this action.";
  else {
    const p = await sendPartner(args.repo, order, args.partner, args.now, args.actor);
    out.partnerSent = p.ok; out.partnerNote = p.ok ? null : p.error;
    order = p.ok ? { ...order, forwardedAt: args.now, forwardError: null } : { ...order, forwardError: p.error };
  }

  if (args.admin) {
    const a = await sendAdminNotice(args.repo, order, args.admin, args.now, args.actor);
    out.adminNotified = a.ok; out.adminNote = a.ok ? null : a.error;
  } else out.adminNote = "Administrator email is not configured for this action.";
  return { ok: true, ...out };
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

// A sent email is only sent again when it never went out or the provider
// reports it failed or bounced - never a duplicate of a delivered email.
async function mayResend(repo: OrderRepo, sentId: string | null): Promise<boolean> {
  if (!sentId) return true;
  return canResendEmail(emailDeliveryLabel(await repo.getEmailStatus(sentId)));
}

// ------------------------------------------- resend the partner email
export async function resendOrderToPartner(args: { repo: OrderRepo; actor: Actor; orderId: string; now: string; partner: PartnerSender }): Promise<Result<{ to: string }>> {
  const o = await args.repo.getOrder(args.orderId);
  if (!o || !canTouchOrder(args.actor, o)) return fail("Order not found.");
  if (o.isTest) return fail("This is a test order. Nothing is sent to Sarsh Solutions.");
  if (o.status === "order_cancelled") return fail("A cancelled order cannot be sent to Sarsh Solutions.");
  if (o.forwardedAt && !(await mayResend(args.repo, o.forwardEmailId))) return fail("This order was already emailed to Sarsh Solutions. It has not been sent again.");
  return sendPartner(args.repo, o, args.partner, args.now, args.actor);
}

// ----------------------------------------- resend the administrator email
export async function resendAdminNotice(args: { repo: OrderRepo; actor: Actor; orderId: string; now: string; admin: AdminSender }): Promise<Result<{ emailId: string }>> {
  const o = await args.repo.getOrder(args.orderId);
  if (!o || !canTouchOrder(args.actor, o)) return fail("Order not found.");
  if (o.adminNotifiedAt && !(await mayResend(args.repo, o.adminNotifyEmailId))) return fail("The administrator was already emailed about this order. It has not been sent again.");
  return sendAdminNotice(args.repo, o, args.admin, args.now, args.actor);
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
