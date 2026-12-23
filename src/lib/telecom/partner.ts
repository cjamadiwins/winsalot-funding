// Partner (Sarsh Solutions / Mr. Harsimran Singh) contact and the referral
// forwarding rules (pure). The email transport is INJECTED so this logic is
// fully testable without sending anything; the real sender is the existing
// sendLeadgenEmail (logged + delivery-tracked), wired in once the telecom
// tables are approved.
import type { ProviderKey } from "./catalogue";
import { providerLabel } from "./order";
import {
  buildPartnerEmailText, canSendToPartner, findDuplicate, validateSubmission,
  type SubmissionDraft, type SubmissionStatus,
} from "./submission";

export type PartnerSettings = {
  partnerName: string; // "Harsimran Singh"
  partnerTitle: string; // "Mr."
  company: string; // "Sarsh Solutions"
  // Recipient per provider. null = NOT configured: forwarding for that
  // provider is blocked rather than falling back to another provider's inbox.
  emailByProvider: Partial<Record<ProviderKey, string | null>>;
};

// Defaults supplied by Winsalot: Mr. Singh handles both Bell and Rogers
// referrals (confirmed by Winsalot 2026-12-17). The live values are stored in
// telecom_settings and admin-editable; these are only the fallback.
export const DEFAULT_PARTNER_SETTINGS: PartnerSettings = {
  partnerName: "Harsimran Singh",
  partnerTitle: "Mr.",
  company: "Sarsh Solutions",
  // TELUS: no partner relationship is confirmed, so no recipient is configured and
  // TELUS referrals/orders can never be forwarded to anyone.
  emailByProvider: { bell: "harsimran@sarshsolutions.ca", rogers: "harsimran@sarshsolutions.ca", telus: null, telusmobility: null },
};

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export function validatePartnerEmail(value: string): string | null {
  const v = value.trim();
  if (!v) return "An email address is required.";
  if (v.length > 200 || !EMAIL_RE.test(v)) return "Enter a single valid email address.";
  return null;
}

export function resolvePartnerRecipient(settings: PartnerSettings, provider: ProviderKey): string | null {
  const e = settings.emailByProvider[provider];
  return e && !validatePartnerEmail(e) ? e.trim() : null;
}

export type ReferralRecord = {
  id: string;
  ref: string;
  status: SubmissionStatus;
  draft: SubmissionDraft;
  approvedBy: string | null;
  quoteRef: string;
};

export type OutgoingEmail = {
  to: string;
  subject: string;
  body: string;
  attachmentFilename: string;
  // Idempotency key: a second forward of the same referral is refused by the
  // existing email layer before anything reaches the mail provider.
  requestKey: string;
};

export type ForwardResult =
  | { ok: true; email: OutgoingEmail; patch: { status: "sent"; sentAt: string; sentBy: string; submittedOn: string; emailId: string } }
  | { ok: false; reason: string };

// Admin forwards an APPROVED referral to the partner. Every gate is checked
// here so no caller can skip one: approval, consent, complete details, a
// configured recipient for that provider, and no duplicate of another live
// referral. The email body is built from referral fields only - it can never
// contain commission rates or any financial dashboard data.
export async function forwardReferral(args: {
  referral: ReferralRecord;
  others: { id: string; draft: SubmissionDraft; status: SubmissionStatus }[];
  settings: PartnerSettings;
  adminId: string;
  adminName: string;
  now: string; // ISO timestamp
  quotePdfFilename: string;
  send: (email: OutgoingEmail) => Promise<{ emailId: string; error?: string }>;
}): Promise<ForwardResult> {
  const r = args.referral;
  if (!canSendToPartner(r.status, r.approvedBy)) return { ok: false, reason: "The referral must be approved by an admin before it is forwarded." };
  const problems = validateSubmission(r.draft);
  if (problems.length) return { ok: false, reason: problems[0] };
  const to = resolvePartnerRecipient(args.settings, r.draft.provider);
  if (!to) return { ok: false, reason: `No partner email is configured for ${providerLabel(r.draft.provider)} referrals.` };
  const dup = findDuplicate(r.draft, args.others.filter((o) => o.id !== r.id));
  if (dup) return { ok: false, reason: "A referral for this customer already exists." };
  const { subject, body } = buildPartnerEmailText({
    partnerName: `${args.settings.partnerTitle} ${args.settings.partnerName.split(" ").slice(-1)[0]}`.trim(),
    draft: r.draft, quoteRef: r.quoteRef, submissionRef: r.ref, sentByName: args.adminName,
  });
  const email: OutgoingEmail = { to, subject, body, attachmentFilename: args.quotePdfFilename, requestKey: `telecom-referral-${r.id}` };
  const res = await args.send(email);
  if (res.error) return { ok: false, reason: `The email could not be sent: ${res.error}` };
  return { ok: true, email, patch: { status: "sent", sentAt: args.now, sentBy: args.adminId, submittedOn: args.now.slice(0, 10), emailId: res.emailId } };
}
