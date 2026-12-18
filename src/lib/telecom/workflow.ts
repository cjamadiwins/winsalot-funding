// Business Telecom live workflows (quote email, referral submit / approve /
// forward / milestones, commission sale + payment recording). Pure
// orchestration: every database write and every email goes through an
// INJECTED repo / sender, so the whole flow is tested against an in-memory
// repo with test records and nothing real is ever sent from a test.
//
// Authorisation rules live here (not only in the UI):
//   - agents may create quotes and submit referrals for approval, and only on
//     their own quotes;
//   - only admins approve, reject, forward, record milestones, and touch any
//     commission data;
//   - nothing reaches the partner unless an admin approved it, consent is
//     recorded, the quote is a real (non-preview) quote, and no duplicate exists.
import type { ProviderKey } from "./catalogue";
import { TELECOM_PROVIDERS } from "./config";
import { nextFollowUpDate } from "./follow-up";
import { forwardReferral, resolvePartnerRecipient, validatePartnerEmail, type OutgoingEmail, type PartnerSettings } from "./partner";
import { validateConfig, type PartnerCommissionConfig } from "./partner-commission";
import { buildQuoteEmailHtml, buildQuoteEmailText, canEmailQuote, type QuoteDocument } from "./quote-document";
import type { QuoteStatus } from "./quote-engine";
import {
  canRecordMilestone, submissionDedupeKeys, validateSubmission,
  type ReferralMilestone, type SubmissionDraft, type SubmissionStatus,
} from "./submission";

export type Actor = { id: string; name: string; level: "admin" | "agent" };

export type QuoteRow = {
  id: string; ref: string; document: QuoteDocument; status: QuoteStatus; createdBy: string;
  sentAt: string | null; emailId: string | null;
  followUpsDone: number; leadId: string | null;
};

export type ReferralRow = {
  id: string; ref: string; provider: ProviderKey; quoteId: string; quoteRef: string; draft: SubmissionDraft;
  status: SubmissionStatus; createdBy: string; approvedBy: string | null; approvedAt: string | null;
  consentRecordedAt: string | null; sentAt: string | null; emailId: string | null;
  submittedOn: string | null; saleConfirmedOn: string | null; installedOn: string | null; commissionPaidOn: string | null;
};

export type AuditEntry = { actorId: string; actorName: string; entityType: string; entityId: string; action: string; detail?: Record<string, unknown> };

export interface TelecomRepo {
  getQuote(id: string): Promise<QuoteRow | null>;
  markQuoteSent(id: string, patch: { sentAt: string; emailId: string; validUntil: string | null; nextFollowUpOn: string | null }): Promise<void>;
  // Re-send of an already-sent quotation: points the quote at the newest email
  // so tracking follows it. Status and the frozen document are untouched.
  markQuoteResent(id: string, patch: { emailId: string; at: string }): Promise<void>;
  countQuoteResends(id: string): Promise<number>;
  recordQuoteOutcome(id: string, patch: { status: "accepted" | "declined"; at: string }): Promise<void>;
  recordQuoteFollowUp(id: string, patch: { followUpsDone: number; nextFollowUpOn: string | null; at: string }): Promise<void>;
  getReferral(id: string): Promise<ReferralRow | null>;
  listReferrals(): Promise<ReferralRow[]>;
  findKeyOwners(keys: string[]): Promise<{ key: string; referralRef: string }[]>;
  insertReferral(a: { provider: ProviderKey; quoteId: string; draft: SubmissionDraft; createdBy: string; consentRecordedAt: string }): Promise<{ id: string; ref: string }>;
  insertKeys(referralId: string, keys: string[]): Promise<"ok" | "conflict">;
  releaseKeys(referralId: string): Promise<void>;
  patchReferral(id: string, patch: Partial<{
    status: SubmissionStatus; approvedBy: string | null; approvedAt: string | null; rejectionReason: string | null;
    sentAt: string; sentBy: string; emailId: string; submittedOn: string;
    saleConfirmedOn: string; installedOn: string; commissionPaidOn: string;
  }>): Promise<void>;
  getPartnerSettings(): Promise<PartnerSettings>;
  savePartnerSettings(s: { bell: string | null; rogers: string | null }, actorId: string): Promise<void>;
  confirmCommissionSale(a: { provider: ProviderKey; referralId: string; confirmedOn: string; actorId: string }): Promise<void>;
  addPayment(a: { provider: ProviderKey; receivedOn: string; forMonth: string; amountCents: number; statementRef: string | null; note: string | null; actorId: string }): Promise<void>;
  saveCommissionConfig(c: PartnerCommissionConfig, actorId: string): Promise<void>;
  cancelCommissionSale(a: { saleId: string; cancelledOn: string; adjustmentCents: number; note: string | null; actorId: string }): Promise<void>;
  audit(e: AuditEntry): Promise<void>;
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const providerName = (p: ProviderKey) => TELECOM_PROVIDERS[p].name;

function canTouchQuote(actor: Actor, q: QuoteRow): boolean {
  return actor.level === "admin" || q.createdBy === actor.id;
}

// ---------------------------------------------------------------- quotes
// Emails the frozen quote document + PDF to the customer. A quote can be sent
// once (request key + status check), only if it is a real quote (not a
// preview) and the customer details are complete.
export async function emailQuote(args: {
  repo: TelecomRepo; actor: Actor; quoteId: string; now: string;
  validityDays?: number | null;
  render: (doc: QuoteDocument) => Promise<Buffer>;
  // Existing consent controls (DNC list, email unsubscribe list). Returns a
  // reason string to BLOCK the send, or null when the address may be emailed.
  // Required: a caller can never skip the consent check.
  checkRecipient: (email: string) => Promise<string | null>;
  // Per-send unsubscribe link and the public site URL for logos in the HTML.
  unsubscribeUrl: (email: string) => Promise<string | undefined>;
  siteUrl: string;
  send: (m: { to: string; toName: string; subject: string; body: string; html: string; filename: string; pdf: Buffer; requestKey: string }) => Promise<{ emailId: string; error?: string; duplicate?: boolean }>;
}): Promise<Result<{ emailId: string }>> {
  const q = await args.repo.getQuote(args.quoteId);
  if (!q || !canTouchQuote(args.actor, q)) return fail("Quotation not found.");
  if (q.status !== "draft" || q.sentAt) return fail("This quotation has already been sent.");
  const gate = canEmailQuote(q.document);
  if (!gate.ok) return fail(gate.reasons[0] ?? "This quotation cannot be emailed.");
  const to = q.document.customer.email.trim();
  const blocked = await args.checkRecipient(to);
  if (blocked) {
    await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "quote", entityId: q.id, action: "email_blocked_consent", detail: { ref: q.ref } });
    return fail(blocked);
  }
  const unsubscribeUrl = await args.unsubscribeUrl(to);
  const { subject, body } = buildQuoteEmailText(q.document, args.actor.name, { unsubscribeUrl });
  const html = buildQuoteEmailHtml(q.document, args.actor.name, { siteUrl: args.siteUrl, unsubscribeUrl });
  const pdf = await args.render(q.document);
  const res = await args.send({
    to, toName: q.document.customer.contactName, subject, body, html,
    filename: `winsalot-quotation-${q.ref}.pdf`, pdf, requestKey: `telecom-quote-${q.id}`,
  });
  if (res.duplicate) return fail("This quotation was already emailed. It has not been sent again.");
  if (res.error || !res.emailId) return fail(`The email could not be sent: ${res.error ?? "unknown error"}`);
  const sentOn = args.now.slice(0, 10);
  await args.repo.markQuoteSent(q.id, {
    sentAt: args.now, emailId: res.emailId, validUntil: q.document.validUntil,
    nextFollowUpOn: nextFollowUpDate({ status: "sent", sentOn, followUpsDone: 0 }),
  });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "quote", entityId: q.id, action: "emailed", detail: { ref: q.ref, emailId: res.emailId } });
  return { ok: true, emailId: res.emailId };
}

// Re-sends the SAME frozen quotation (same ref, same prices) to the customer.
// Only an already-sent quote that has not been accepted/declined can be
// re-sent; the consent checks run again and each re-send has its own
// idempotency key, so a double-click cannot send twice.
export async function resendQuote(args: {
  repo: TelecomRepo; actor: Actor; quoteId: string; now: string;
  render: (doc: QuoteDocument) => Promise<Buffer>;
  checkRecipient: (email: string) => Promise<string | null>;
  unsubscribeUrl: (email: string) => Promise<string | undefined>;
  siteUrl: string;
  send: (m: { to: string; toName: string; subject: string; body: string; html: string; filename: string; pdf: Buffer; requestKey: string }) => Promise<{ emailId: string; error?: string; duplicate?: boolean }>;
}): Promise<Result<{ emailId: string }>> {
  const q = await args.repo.getQuote(args.quoteId);
  if (!q || !canTouchQuote(args.actor, q)) return fail("Quotation not found.");
  if (!["sent", "delivered", "opened"].includes(q.status) || !q.sentAt) return fail(q.status === "draft" ? "Send the quotation first; only a sent quotation can be re-sent." : "This quotation has been answered; create a revised quotation instead.");
  const gate = canEmailQuote(q.document);
  if (!gate.ok) return fail(gate.reasons[0] ?? "This quotation cannot be emailed.");
  const to = q.document.customer.email.trim();
  const blocked = await args.checkRecipient(to);
  if (blocked) {
    await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "quote", entityId: q.id, action: "email_blocked_consent", detail: { ref: q.ref, resend: true } });
    return fail(blocked);
  }
  const n = (await args.repo.countQuoteResends(q.id)) + 1;
  const unsubscribeUrl = await args.unsubscribeUrl(to);
  const { subject, body } = buildQuoteEmailText(q.document, args.actor.name, { unsubscribeUrl });
  const pdf = await args.render(q.document);
  const res = await args.send({
    to, toName: q.document.customer.contactName, subject: `Reminder: ${subject}`, body,
    html: buildQuoteEmailHtml(q.document, args.actor.name, { siteUrl: args.siteUrl, unsubscribeUrl }), filename: `winsalot-quotation-${q.ref}.pdf`, pdf,
    requestKey: `telecom-quote-${q.id}-resend-${n}`,
  });
  if (res.duplicate) return fail("This re-send was already processed. It has not been sent again.");
  if (res.error || !res.emailId) return fail(`The email could not be sent: ${res.error ?? "unknown error"}`);
  await args.repo.markQuoteResent(q.id, { emailId: res.emailId, at: args.now });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "quote", entityId: q.id, action: "resent", detail: { ref: q.ref, emailId: res.emailId, count: n } });
  return { ok: true, emailId: res.emailId };
}

// The customer answered: they want to proceed (accepted) or not (declined).
// Allowed only on a quote that was actually sent. The owner or an admin records it.
export async function recordQuoteResponse(args: {
  repo: TelecomRepo; actor: Actor; quoteId: string; response: "accepted" | "declined"; now: string;
}): Promise<Result> {
  const q = await args.repo.getQuote(args.quoteId);
  if (!q || !canTouchQuote(args.actor, q)) return fail("Quotation not found.");
  if (!["sent", "delivered", "opened"].includes(q.status)) return fail(q.status === "draft" ? "Send the quotation to the customer before recording a response." : "A response has already been recorded for this quotation.");
  await args.repo.recordQuoteOutcome(q.id, { status: args.response, at: args.now });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "quote", entityId: q.id, action: `customer_${args.response}`, detail: { ref: q.ref } });
  return { ok: true };
}

// Logs a follow-up contact and schedules the next one (or none when the cadence is finished).
export async function recordFollowUp(args: { repo: TelecomRepo; actor: Actor; quoteId: string; now: string }): Promise<Result<{ next: string | null }>> {
  const q = await args.repo.getQuote(args.quoteId);
  if (!q || !canTouchQuote(args.actor, q)) return fail("Quotation not found.");
  if (!["sent", "delivered", "opened"].includes(q.status) || !q.sentAt) return fail("Only an open, sent quotation can be followed up.");
  const done = q.followUpsDone + 1;
  const next = nextFollowUpDate({ status: q.status, sentOn: q.sentAt.slice(0, 10), followUpsDone: done });
  await args.repo.recordQuoteFollowUp(q.id, { followUpsDone: done, nextFollowUpOn: next, at: args.now });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "quote", entityId: q.id, action: "follow_up_logged", detail: { ref: q.ref, done } });
  return { ok: true, next };
}

// ------------------------------------------------------------- referrals
// Agent or admin submits a referral FOR APPROVAL. Nothing is emailed.
export async function submitReferral(args: {
  repo: TelecomRepo; actor: Actor; quoteId: string; provider: ProviderKey; now: string;
  consentGiven: boolean; phone: string;
}): Promise<Result<{ id: string; ref: string }>> {
  const q = await args.repo.getQuote(args.quoteId);
  if (!q || !canTouchQuote(args.actor, q)) return fail("Quotation not found.");
  const doc = q.document;
  if (doc.isPreview) return fail("A preview quotation cannot be referred to the partner. Issue a real quotation first.");
  // Conversion rule: only after the customer has confirmed they want to proceed.
  if (q.status !== "accepted") return fail("Record that the customer wants to proceed (quotation accepted) before submitting a referral.");
  if (!doc.providers.some((p) => p.provider === args.provider)) return fail(`This quotation does not include ${providerName(args.provider)} services.`);
  const draft: SubmissionDraft = {
    provider: args.provider,
    businessName: doc.customer.businessName, contactName: doc.customer.contactName,
    phone: args.phone || doc.customer.phone, email: doc.customer.email,
    serviceAddress: doc.customer.serviceAddress, province: doc.province,
    quoteRef: q.ref, quotePdfAttached: true,
    ...(doc.request?.addressType === "residential" ? { residential: true } : {}),
    consentGiven: args.consentGiven, consentRecordedAt: args.consentGiven ? args.now : null,
  };
  const problems = validateSubmission(draft);
  if (problems.length) return fail(problems[0]);
  const keys = submissionDedupeKeys(draft);
  const owners = await args.repo.findKeyOwners(keys);
  if (owners.length) return fail(`A ${providerName(args.provider)} referral for this customer already exists (${owners[0].referralRef}).`);
  const row = await args.repo.insertReferral({ provider: args.provider, quoteId: q.id, draft, createdBy: args.actor.id, consentRecordedAt: args.now });
  if ((await args.repo.insertKeys(row.id, keys)) === "conflict") {
    // Lost a race with another submission of the same customer: withdraw this one.
    await args.repo.patchReferral(row.id, { status: "rejected", rejectionReason: "Duplicate referral" });
    return fail("A referral for this customer was just submitted by someone else. This one was not created.");
  }
  await args.repo.patchReferral(row.id, { status: "pending_approval" });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "referral", entityId: row.id, action: "submitted_for_approval", detail: { ref: row.ref, provider: args.provider, quoteRef: q.ref } });
  return { ok: true, id: row.id, ref: row.ref };
}

export async function approveReferral(args: { repo: TelecomRepo; actor: Actor; referralId: string; now: string }): Promise<Result> {
  if (args.actor.level !== "admin") return fail("Only an admin can approve a referral.");
  const r = await args.repo.getReferral(args.referralId);
  if (!r) return fail("Referral not found.");
  if (r.status !== "pending_approval") return fail("Only a referral awaiting approval can be approved.");
  if (!r.consentRecordedAt) return fail("Customer consent has not been recorded.");
  const problems = validateSubmission(r.draft);
  if (problems.length) return fail(problems[0]);
  const settings = await args.repo.getPartnerSettings();
  if (!resolvePartnerRecipient(settings, r.provider)) return fail(`No partner email is configured for ${providerName(r.provider)} referrals.`);
  await args.repo.patchReferral(r.id, { status: "approved", approvedBy: args.actor.id, approvedAt: args.now });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "referral", entityId: r.id, action: "approved", detail: { ref: r.ref } });
  return { ok: true };
}

export async function rejectReferral(args: { repo: TelecomRepo; actor: Actor; referralId: string; reason: string }): Promise<Result> {
  if (args.actor.level !== "admin") return fail("Only an admin can reject a referral.");
  const r = await args.repo.getReferral(args.referralId);
  if (!r) return fail("Referral not found.");
  if (r.status !== "pending_approval" && r.status !== "approved") return fail("This referral can no longer be rejected.");
  const reason = args.reason.trim().slice(0, 300);
  if (!reason) return fail("A reason is required.");
  await args.repo.patchReferral(r.id, { status: "rejected", rejectionReason: reason, approvedBy: null, approvedAt: null });
  await args.repo.releaseKeys(r.id); // a rejected customer may be referred again
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "referral", entityId: r.id, action: "rejected", detail: { ref: r.ref, reason } });
  return { ok: true };
}

// Admin forwards an APPROVED referral to the partner (the only path that
// emails the partner). All gates live in forwardReferral().
export async function forwardApprovedReferral(args: {
  repo: TelecomRepo; actor: Actor; referralId: string; now: string;
  render: (doc: QuoteDocument) => Promise<Buffer>;
  send: (m: OutgoingEmail & { pdf: Buffer; toName: string }) => Promise<{ emailId: string; error?: string; duplicate?: boolean }>;
}): Promise<Result<{ to: string }>> {
  if (args.actor.level !== "admin") return fail("Only an admin can forward a referral.");
  const r = await args.repo.getReferral(args.referralId);
  if (!r) return fail("Referral not found.");
  if (r.status === "sent" || r.sentAt) return fail("This referral was already sent to the partner.");
  const q = await args.repo.getQuote(r.quoteId);
  if (!q) return fail("The referral's quotation could not be found.");
  const settings = await args.repo.getPartnerSettings();
  const all = await args.repo.listReferrals();
  let duplicate = false;
  const pdf = await args.render(q.document);
  const result = await forwardReferral({
    referral: { id: r.id, ref: r.ref, status: r.status, draft: r.draft, approvedBy: r.approvedBy, quoteRef: q.ref },
    others: all.filter((o) => o.id !== r.id).map((o) => ({ id: o.id, draft: o.draft, status: o.status })),
    settings, adminId: args.actor.id, adminName: args.actor.name, now: args.now,
    quotePdfFilename: `winsalot-quotation-${q.ref}.pdf`,
    send: async (email) => {
      const res = await args.send({ ...email, pdf, toName: `${settings.partnerTitle} ${settings.partnerName}` });
      if (res.duplicate) { duplicate = true; return { emailId: res.emailId }; }
      return res;
    },
  });
  if (duplicate) return fail("This referral was already emailed to the partner. It has not been sent again.");
  if (!result.ok) return fail(result.reason);
  await args.repo.patchReferral(r.id, { status: "sent", sentAt: result.patch.sentAt, sentBy: result.patch.sentBy, emailId: result.patch.emailId, submittedOn: result.patch.submittedOn });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "referral", entityId: r.id, action: "forwarded_to_partner", detail: { ref: r.ref, provider: r.provider, to: result.email.to, emailId: result.patch.emailId } });
  return { ok: true, to: result.email.to };
}

// Admin records submitted -> sale confirmed -> installed -> commission paid, in order.
// A confirmed sale also creates the (admin-only) commission sale record.
export async function recordMilestone(args: {
  repo: TelecomRepo; actor: Actor; referralId: string; milestone: Exclude<ReferralMilestone, "submitted">; date: string;
}): Promise<Result> {
  if (args.actor.level !== "admin") return fail("Only an admin can record order milestones.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) return fail("Enter a valid date.");
  const r = await args.repo.getReferral(args.referralId);
  if (!r) return fail("Referral not found.");
  if (r.status !== "sent" && r.status !== "partner_responded") return fail("The referral must be sent to the partner first.");
  const dates = { submitted: r.submittedOn ?? undefined, sale_confirmed: r.saleConfirmedOn ?? undefined, installed: r.installedOn ?? undefined, commission_paid: r.commissionPaidOn ?? undefined };
  const err = canRecordMilestone(dates, args.milestone, args.date);
  if (err) return fail(err);
  if (args.milestone === "sale_confirmed") {
    await args.repo.patchReferral(r.id, { saleConfirmedOn: args.date, status: "partner_responded" });
    await args.repo.confirmCommissionSale({ provider: r.provider, referralId: r.id, confirmedOn: args.date, actorId: args.actor.id });
  } else if (args.milestone === "installed") {
    await args.repo.patchReferral(r.id, { installedOn: args.date });
  } else {
    await args.repo.patchReferral(r.id, { commissionPaidOn: args.date });
  }
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "referral", entityId: r.id, action: `milestone_${args.milestone}`, detail: { ref: r.ref, date: args.date } });
  return { ok: true };
}

// ------------------------------------------------------ settings (admin)
export async function savePartnerEmails(args: { repo: TelecomRepo; actor: Actor; bell: string; rogers: string }): Promise<Result> {
  if (args.actor.level !== "admin") return fail("Only an admin can change partner settings.");
  for (const [label, v] of [["Bell", args.bell], ["Rogers", args.rogers]] as const) {
    if (v.trim() === "") continue; // blank = not configured; that provider is then blocked
    const e = validatePartnerEmail(v);
    if (e) return fail(`${label}: ${e}`);
  }
  await args.repo.savePartnerSettings({ bell: args.bell.trim() || null, rogers: args.rogers.trim() || null }, args.actor.id);
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "settings", entityId: "partner", action: "partner_email_changed", detail: { bellConfigured: !!args.bell.trim(), rogersConfigured: !!args.rogers.trim() } });
  return { ok: true };
}

// ------------------------------------------------- commission (admin only)
export async function recordPartnerPayment(args: {
  repo: TelecomRepo; actor: Actor; provider: ProviderKey; receivedOn: string; forMonth: string; amountCents: number; statementRef: string; note: string;
}): Promise<Result> {
  if (args.actor.level !== "admin") return fail("Only an admin can record commission payments.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.receivedOn)) return fail("Enter a valid received date.");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(args.forMonth)) return fail("Enter the month the payment is for (YYYY-MM).");
  if (!Number.isInteger(args.amountCents) || args.amountCents === 0 || Math.abs(args.amountCents) > 100_000_000) return fail("Enter a non-zero amount (use a negative amount for a chargeback).");
  await args.repo.addPayment({ provider: args.provider, receivedOn: args.receivedOn, forMonth: args.forMonth, amountCents: args.amountCents, statementRef: args.statementRef.trim().slice(0, 80) || null, note: args.note.trim().slice(0, 300) || null, actorId: args.actor.id });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "commission_payment", entityId: args.provider, action: "recorded", detail: { forMonth: args.forMonth } });
  return { ok: true };
}

export async function saveCommissionSettings(args: { repo: TelecomRepo; actor: Actor; config: PartnerCommissionConfig }): Promise<Result> {
  if (args.actor.level !== "admin") return fail("Only an admin can change commission settings.");
  const errs = validateConfig(args.config);
  if (errs.length) return fail(errs[0]);
  await args.repo.saveCommissionConfig(args.config, args.actor.id);
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "commission_settings", entityId: args.config.provider, action: "updated" });
  return { ok: true };
}

export async function cancelCommissionSale(args: {
  repo: TelecomRepo; actor: Actor; saleId: string; cancelledOn: string; adjustmentCents: number; note: string;
}): Promise<Result> {
  if (args.actor.level !== "admin") return fail("Only an admin can change commission sales.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.cancelledOn)) return fail("Enter a valid date.");
  if (!Number.isInteger(args.adjustmentCents)) return fail("Enter a valid adjustment.");
  await args.repo.cancelCommissionSale({ saleId: args.saleId, cancelledOn: args.cancelledOn, adjustmentCents: args.adjustmentCents, note: args.note.trim().slice(0, 300) || null, actorId: args.actor.id });
  await args.repo.audit({ actorId: args.actor.id, actorName: args.actor.name, entityType: "commission_sale", entityId: args.saleId, action: "cancelled" });
  return { ok: true };
}
