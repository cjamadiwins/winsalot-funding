// Partner submission validation, duplicate prevention and approval workflow (pure).
import { normalizePhoneNumber } from "@/lib/dnc-types";
import type { ProviderKey } from "./catalogue";
import { ROGERS_XFINITY_NAME } from "./config";

export const SUBMISSION_STATUSES = ["draft", "pending_approval", "approved", "sent", "rejected", "partner_responded"] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export type SubmissionDraft = {
  provider: ProviderKey;
  businessName: string;
  contactName: string;
  phone: string;
  email: string;
  serviceAddress: string;
  province: string;
  quoteRef: string | null;
  quotePdfAttached: boolean;
  consentGiven: boolean;
  consentRecordedAt: string | null;
  // Rogers Xfinity Residential referral (residential address; business name optional).
  residential?: boolean;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSubmission(d: SubmissionDraft): string[] {
  const errs: string[] = [];
  if (!d.residential && !d.businessName.trim()) errs.push("Business name is required.");
  if (!d.contactName.trim()) errs.push("Contact name is required.");
  const phone = normalizePhoneNumber(d.phone);
  if (!phone || phone.length !== 10) errs.push("A valid 10-digit phone number is required.");
  if (!EMAIL_RE.test(d.email.trim())) errs.push("A valid email address is required.");
  if (!d.serviceAddress.trim()) errs.push("Service address is required.");
  if (!d.province.trim()) errs.push("Province is required.");
  if (!d.quoteRef) errs.push("A quotation reference is required.");
  if (!d.quotePdfAttached) errs.push("The quotation PDF must be attached.");
  if (!d.consentGiven || !d.consentRecordedAt) errs.push("Customer consent to share their details with the partner must be recorded.");
  return errs;
}

// Same provider + same normalized phone or same lowercased email + same
// normalized address = duplicate. Stable key so the DB can enforce it uniquely.
export function submissionDedupeKeys(d: Pick<SubmissionDraft, "provider" | "phone" | "email" | "serviceAddress">): string[] {
  const keys: string[] = [];
  const phone = normalizePhoneNumber(d.phone);
  if (phone) keys.push(`${d.provider}|phone|${phone}`);
  const email = d.email.trim().toLowerCase();
  if (email) keys.push(`${d.provider}|email|${email}`);
  const addr = d.serviceAddress.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (addr) keys.push(`${d.provider}|addr|${addr}`);
  return keys;
}

export function findDuplicate(
  draft: SubmissionDraft,
  existing: { id: string; draft: SubmissionDraft; status: SubmissionStatus }[],
): string | null {
  const mine = new Set(submissionDedupeKeys(draft));
  for (const e of existing) {
    if (e.status === "rejected") continue;
    if (submissionDedupeKeys(e.draft).some((k) => mine.has(k))) return e.id;
  }
  return null;
}

const NEXT: Record<SubmissionStatus, SubmissionStatus[]> = {
  draft: ["pending_approval"],
  pending_approval: ["approved", "rejected"],
  approved: ["sent"],
  sent: ["partner_responded"],
  rejected: ["draft"],
  partner_responded: [],
};

export function canSubmissionTransition(from: SubmissionStatus, to: SubmissionStatus): boolean {
  return NEXT[from].includes(to);
}

// Admin approval is mandatory before anything is emailed to the partner.
export function canSendToPartner(status: SubmissionStatus, approvedBy: string | null): boolean {
  return status === "approved" && !!approvedBy;
}

// ---------------------------------------------------------------------
// Post-send tracking: submission -> sale confirmation -> installation ->
// commission payment. Each milestone needs the previous one and is recorded
// with its date; nothing is inferred.
// ---------------------------------------------------------------------
export const REFERRAL_MILESTONES = ["submitted", "sale_confirmed", "installed", "commission_paid"] as const;
export type ReferralMilestone = (typeof REFERRAL_MILESTONES)[number];

export type ReferralMilestoneDates = Partial<Record<ReferralMilestone, string>>; // ISO dates

export const REFERRAL_MILESTONE_LABELS: Record<ReferralMilestone, string> = {
  submitted: "Submitted to partner",
  sale_confirmed: "Sale confirmed",
  installed: "Installed",
  commission_paid: "Commission paid",
};

// Latest milestone reached, or null before the referral is sent.
export function currentMilestone(d: ReferralMilestoneDates): ReferralMilestone | null {
  let hit: ReferralMilestone | null = null;
  for (const m of REFERRAL_MILESTONES) if (d[m]) hit = m;
  return hit;
}

export function canRecordMilestone(d: ReferralMilestoneDates, next: ReferralMilestone, date: string): string | null {
  if (d[next]) return `${REFERRAL_MILESTONE_LABELS[next]} is already recorded.`;
  const idx = REFERRAL_MILESTONES.indexOf(next);
  if (idx > 0) {
    const prev = REFERRAL_MILESTONES[idx - 1];
    if (!d[prev]) return `${REFERRAL_MILESTONE_LABELS[prev]} must be recorded first.`;
    if (date < d[prev]!) return `${REFERRAL_MILESTONE_LABELS[next]} cannot be dated before ${REFERRAL_MILESTONE_LABELS[prev].toLowerCase()}.`;
  }
  return null;
}

// How a milestone maps onto the sales pipeline and commission tracking, so
// the three views never disagree.
export function pipelineStageForMilestone(m: ReferralMilestone): "submitted_to_partner" | "order_confirmed" | "service_activated" | "commission_received" {
  return m === "submitted" ? "submitted_to_partner" : m === "sale_confirmed" ? "order_confirmed" : m === "installed" ? "service_activated" : "commission_received";
}

// Commission is "expected" at submission, "earned" once installed, "received" when paid.
export function commissionStatusForMilestone(m: ReferralMilestone | null): "expected" | "earned" | "received" | null {
  return m === null ? null : m === "commission_paid" ? "received" : m === "installed" ? "earned" : "expected";
}

// Plain-text email to the partner. Only what the partner needs to action the
// referral; internal notes are never included. Sent only after admin approval.
export function buildPartnerEmailText(args: {
  partnerName: string;
  draft: SubmissionDraft;
  quoteRef: string;
  submissionRef: string;
  sentByName: string;
}): { subject: string; body: string } {
  const d = args.draft;
  const xfinity = d.provider === "rogers" && !!d.residential;
  const provider = xfinity ? ROGERS_XFINITY_NAME : d.provider === "bell" ? "Bell Business" : d.provider === "telus" ? "TELUS Internet" : "Rogers Business";
  const tag = xfinity ? "ROGERS XFINITY" : d.provider === "bell" ? "BELL" : d.provider === "telus" ? "TELUS" : "ROGERS";
  const who = d.businessName.trim() || d.contactName;
  const body = [
    `Hello ${args.partnerName},`,
    "",
    `PROVIDER: ${provider.toUpperCase()}`,
    "",
    `Please find a customer referral for ${provider} (reference ${args.submissionRef}). The customer is interested in ${provider} services only. The customer has agreed to share their details with you; consent was recorded ${d.consentRecordedAt ?? ""}.`,
    "",
    ...(d.businessName.trim() ? [`Business: ${d.businessName}`] : []),
    ...(xfinity ? ["Service address type: Residential"] : []),
    `Contact: ${d.contactName}`,
    `Phone: ${d.phone}`,
    `Email: ${d.email}`,
    `Service address: ${d.serviceAddress}`,
    `Province: ${d.province}`,
    `Quotation: ${args.quoteRef} (PDF attached)`,
    "",
    "The quotation is subject to service availability, eligibility and final provider approval. Please reply with the order status so we can keep our records current.",
    "",
    args.sentByName,
    "Winsalot Corp.",
  ].join("\n");
  return { subject: `[${tag}] Customer referral ${args.submissionRef} - ${provider} - ${who}`, body };
}
