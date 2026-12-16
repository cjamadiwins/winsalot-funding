// Partner submission validation, duplicate prevention and approval workflow (pure).
import { normalizePhoneNumber } from "@/lib/dnc-types";
import type { ProviderKey } from "./catalogue";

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
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSubmission(d: SubmissionDraft): string[] {
  const errs: string[] = [];
  if (!d.businessName.trim()) errs.push("Business name is required.");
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
