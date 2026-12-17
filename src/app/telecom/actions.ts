"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sendLeadgenEmail } from "@/lib/leadgen-email";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomAdmin, requireTelecomUser } from "@/lib/telecom-auth";
import { MOCK_CATALOGUE, type ProviderKey } from "@/lib/telecom/catalogue";
import type { PartnerCommissionConfig } from "@/lib/telecom/partner-commission";
import { buildQuoteDocument } from "@/lib/telecom/quote-document";
import { renderQuotePdf } from "@/lib/telecom/quote-pdf";
import { parseQuoteBody } from "@/lib/telecom/quote-request";
import { createQuoteRecord, createSupabaseTelecomRepo } from "@/lib/telecom/store";
import {
  approveReferral, cancelCommissionSale, emailQuote, forwardApprovedReferral, recordMilestone, recordPartnerPayment,
  rejectReferral, saveCommissionSettings, savePartnerEmails, submitReferral, type Actor,
} from "@/lib/telecom/workflow";

// Every action authorises first (feature flag + role), then runs the tested
// workflow against the live tables. Admin-only operations call
// requireTelecomAdmin(), which 404s agents before anything is read or written;
// the workflow functions re-check the level, and the database policies are the
// third layer.
async function actor(admin: boolean): Promise<Actor> {
  const access = admin ? await requireTelecomAdmin() : await requireTelecomUser();
  return { id: access.user.id, name: access.user.full_name || access.user.email, level: access.level };
}

const PROVIDERS: ProviderKey[] = ["bell", "rogers"];
const asProvider = (v: FormDataEntryValue | null): ProviderKey | null => (PROVIDERS.includes(v as ProviderKey) ? (v as ProviderKey) : null);
const text = (f: FormData, k: string, max = 300): string => (typeof f.get(k) === "string" ? (f.get(k) as string).trim().slice(0, max) : "");

function back(path: string, kind: "ok" | "error", message: string): never {
  revalidatePath("/telecom", "layout");
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}`);
}

// ---- quotes (called from the client QuoteBuilder; return a plain result)
export type QuoteActionResult = { ok: true; ref: string; emailed: boolean } | { ok: false; error: string };

export async function saveQuoteAction(body: unknown, emailToCustomer: boolean): Promise<QuoteActionResult> {
  const who = await actor(false);
  const parsed = parseQuoteBody(body);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const today = new Date().toISOString().slice(0, 10);
  const db = getSupabaseAdmin();
  const quote = await createQuoteRecord(db, {
    province: parsed.value.input.province, mode: parsed.value.input.mode, customerEmail: parsed.value.customer.email, createdBy: who.id,
    // Prices, taxes and credits are recomputed here, never trusted from the browser.
    buildDocument: (ref) => buildQuoteDocument({ ref, issuedOn: today, validityDays: null, customer: parsed.value.customer, input: { ...parsed.value.input, asOf: today }, catalogue: MOCK_CATALOGUE }),
  });
  await createSupabaseTelecomRepo(db).audit({ actorId: who.id, actorName: who.name, entityType: "quote", entityId: quote.id, action: "created", detail: { ref: quote.ref, mode: parsed.value.input.mode } });
  if (!emailToCustomer) { revalidatePath("/telecom/quotes"); return { ok: true, ref: quote.ref, emailed: false }; }
  const res = await emailQuote({
    repo: createSupabaseTelecomRepo(db), actor: who, quoteId: quote.id, now: new Date().toISOString(),
    render: renderQuotePdf,
    send: (m) => sendLeadgenEmail(db, {
      clientId: null, toEmail: m.to, toName: m.toName, subject: m.subject, body: m.body, sentBy: who.id, clientVisible: false,
      requestKey: m.requestKey, attachments: [{ filename: m.filename, content: m.pdf }],
    }),
  });
  revalidatePath("/telecom/quotes");
  if (!res.ok) return { ok: false, error: `Quote ${quote.ref} was saved as a draft. ${res.error}` };
  return { ok: true, ref: quote.ref, emailed: true };
}

// ---- referrals
export async function submitReferralAction(form: FormData): Promise<void> {
  const who = await actor(false);
  const provider = asProvider(form.get("provider"));
  const quoteId = text(form, "quoteId", 64);
  if (!provider || !quoteId) back("/telecom/submissions", "error", "Choose a quotation and a provider.");
  const res = await submitReferral({
    repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, quoteId, provider, now: new Date().toISOString(),
    consentGiven: form.get("consent") === "on", phone: text(form, "phone", 40),
  });
  back("/telecom/submissions", res.ok ? "ok" : "error", res.ok ? `Referral ${res.ref} submitted for admin approval.` : res.error);
}

export async function approveReferralAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const res = await approveReferral({ repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, referralId: text(form, "id", 64), now: new Date().toISOString() });
  back("/telecom/submissions", res.ok ? "ok" : "error", res.ok ? "Referral approved. It has not been emailed yet." : res.error);
}

export async function rejectReferralAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const res = await rejectReferral({ repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, referralId: text(form, "id", 64), reason: text(form, "reason") });
  back("/telecom/submissions", res.ok ? "ok" : "error", res.ok ? "Referral rejected." : res.error);
}

export async function forwardReferralAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const db = getSupabaseAdmin();
  const res = await forwardApprovedReferral({
    repo: createSupabaseTelecomRepo(db), actor: who, referralId: text(form, "id", 64), now: new Date().toISOString(), render: renderQuotePdf,
    send: (m) => sendLeadgenEmail(db, {
      clientId: null, toEmail: m.to, toName: m.toName, subject: m.subject, body: m.body, sentBy: who.id, clientVisible: false,
      requestKey: m.requestKey, attachments: [{ filename: m.attachmentFilename, content: m.pdf }],
    }),
  });
  back("/telecom/submissions", res.ok ? "ok" : "error", res.ok ? `Referral emailed to ${res.to}.` : res.error);
}

export async function recordMilestoneAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const m = text(form, "milestone", 20);
  if (m !== "sale_confirmed" && m !== "installed" && m !== "commission_paid") back("/telecom/submissions", "error", "Unknown milestone.");
  const res = await recordMilestone({
    repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, referralId: text(form, "id", 64),
    milestone: m as "sale_confirmed" | "installed" | "commission_paid", date: text(form, "date", 10),
  });
  back("/telecom/submissions", res.ok ? "ok" : "error", res.ok ? "Milestone recorded." : res.error);
}

// ---- settings (admin)
export async function savePartnerEmailsAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const res = await savePartnerEmails({ repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, bell: text(form, "bell", 200), rogers: text(form, "rogers", 200) });
  back("/telecom/settings", res.ok ? "ok" : "error", res.ok ? "Partner emails saved." : res.error);
}

// ---- commission (admin only; each action 404s non-admins first)
export async function recordPartnerPaymentAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const provider = asProvider(form.get("provider"));
  if (!provider) back("/telecom/commissions", "error", "Choose a provider.");
  const dollars = Number(text(form, "amount", 20));
  const res = await recordPartnerPayment({
    repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, provider: provider!, receivedOn: text(form, "receivedOn", 10), forMonth: text(form, "forMonth", 7),
    amountCents: Number.isFinite(dollars) ? Math.round(dollars * 100) : 0, statementRef: text(form, "statementRef", 80), note: text(form, "note"),
  });
  back("/telecom/commissions", res.ok ? "ok" : "error", res.ok ? "Payment recorded." : res.error);
}

export async function saveCommissionSettingsAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const provider = asProvider(form.get("provider"));
  if (!provider) back("/telecom/commissions", "error", "Choose a provider.");
  const tiers = text(form, "tiers", 400).split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const [min, pct] = l.split(/[\s,:@]+/);
    return { minSales: Number(min), multiplierBp: Math.round(Number(pct) * 100) };
  });
  const dollars = Number(text(form, "base", 20));
  const config: PartnerCommissionConfig = {
    provider: provider!, baseCents: Number.isFinite(dollars) ? Math.round(dollars * 100) : 0, tiers,
    method: text(form, "method", 12) === "marginal" ? "marginal" : "retroactive", confirmedByPartner: form.get("confirmed") === "on",
  };
  const res = await saveCommissionSettings({ repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, config });
  back("/telecom/commissions", res.ok ? "ok" : "error", res.ok ? "Commission settings saved." : res.error);
}

export async function cancelCommissionSaleAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const dollars = Number(text(form, "adjustment", 20) || "0");
  const res = await cancelCommissionSale({
    repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, saleId: text(form, "id", 64),
    cancelledOn: text(form, "date", 10), adjustmentCents: Number.isFinite(dollars) ? Math.round(dollars * 100) : 0, note: text(form, "note"),
  });
  back("/telecom/commissions", res.ok ? "ok" : "error", res.ok ? "Sale cancelled." : res.error);
}
