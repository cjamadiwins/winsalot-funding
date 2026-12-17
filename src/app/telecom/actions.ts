"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isEmailSuppressed, createUnsubscribeToken } from "@/lib/crm-email-suppression";
import { getSiteUrl } from "@/lib/site-url";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { sendLeadgenEmail } from "@/lib/leadgen-email";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomAdmin, requireTelecomUser } from "@/lib/telecom-auth";
import { MOCK_CATALOGUE, type ProviderKey } from "@/lib/telecom/catalogue";
import type { PartnerCommissionConfig } from "@/lib/telecom/partner-commission";
import { buildQuoteDocument } from "@/lib/telecom/quote-document";
import { renderQuotePdf } from "@/lib/telecom/quote-pdf";
import { validatePromotion, type Promotion } from "@/lib/telecom/promotions";
import { loadPromotions } from "@/lib/telecom/promotions-store";
import { parseQuoteBody } from "@/lib/telecom/quote-request";
import { createQuoteRecord, createSupabaseTelecomRepo } from "@/lib/telecom/store";
import {
  approveReferral, cancelCommissionSale, emailQuote, forwardApprovedReferral, recordMilestone, recordPartnerPayment,
  recordFollowUp, recordQuoteResponse, rejectReferral, resendQuote, saveCommissionSettings, savePartnerEmails, submitReferral, type Actor,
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

const PROVIDERS: ProviderKey[] = ["bell", "rogers", "telus"];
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
  const promotions = await loadPromotions(db);
  // A lead link is kept only if the signed-in user can actually see that lead (their own RLS view).
  let leadId: string | null = null;
  if (parsed.value.leadId) {
    const { data: lead } = await (await createSupabaseServerClient()).from("leadgen_leads").select("id").eq("id", parsed.value.leadId).maybeSingle();
    leadId = lead ? (lead.id as string) : null;
  }
  // Revising: only the quote's owner or an admin may base a new quotation on it.
  let revisionOf: string | undefined;
  if (parsed.value.reviseOf) {
    const orig = await createSupabaseTelecomRepo(db).getQuote(parsed.value.reviseOf);
    if (!orig || (who.level !== "admin" && orig.createdBy !== who.id)) return { ok: false, error: "The quotation to revise was not found." };
    revisionOf = orig.ref;
    if (!leadId) leadId = orig.leadId;
  }
  const quote = await createQuoteRecord(db, {
    province: parsed.value.input.province, mode: parsed.value.input.mode, customerEmail: parsed.value.customer.email, createdBy: who.id, leadId,
    // Prices, taxes and credits are recomputed here, never trusted from the browser.
    buildDocument: (ref) => buildQuoteDocument({ ref, issuedOn: today, validityDays: null, customer: parsed.value.customer, input: { ...parsed.value.input, asOf: today }, catalogue: MOCK_CATALOGUE, promotions, revisionOf, telusBusinessConfirmed: parsed.value.telusBusinessConfirmed }),
  });
  await createSupabaseTelecomRepo(db).audit({ actorId: who.id, actorName: who.name, entityType: "quote", entityId: quote.id, action: revisionOf ? "revised" : "created", detail: { ref: quote.ref, mode: parsed.value.input.mode, ...(revisionOf ? { revisionOf } : {}) } });
  if (!emailToCustomer) { revalidatePath("/telecom/quotes"); return { ok: true, ref: quote.ref, emailed: false }; }
  const res = await emailQuote({
    repo: createSupabaseTelecomRepo(db), actor: who, quoteId: quote.id, now: new Date().toISOString(),
    render: renderQuotePdf,
    // Existing suppression controls: DNC list + email unsubscribe list (bounces are checked inside sendLeadgenEmail).
    checkRecipient: async (email) => ((await isEmailSuppressed(email)) ? "This customer has unsubscribed or is on the do-not-contact list, so no email was sent." : null),
    unsubscribeUrl: async (email) => `${getSiteUrl()}/unsubscribe/${await createUnsubscribeToken(email, null)}`,
    siteUrl: getSiteUrl(),
    send: (m) => sendLeadgenEmail(db, {
      clientId: null, leadId, toEmail: m.to, toName: m.toName, subject: m.subject, body: m.body, html: m.html, text: m.body, sentBy: who.id, clientVisible: false,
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
  // From a quotation row the agent returns to the quotations page; the admin approves it under Partner Submissions.
  back(text(form, "returnTo", 10) === "quotes" ? "/telecom/quotes" : "/telecom/submissions", res.ok ? "ok" : "error", res.ok ? `Referral ${res.ref} submitted for admin approval. Nothing is sent to the partner until an admin approves it.` : res.error);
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

// ---- quote history: customer response + follow-ups (owner or admin)
export async function recordQuoteResponseAction(form: FormData): Promise<void> {
  const who = await actor(false);
  const response = text(form, "response", 10);
  if (response !== "accepted" && response !== "declined") back("/telecom/quotes", "error", "Unknown response.");
  const res = await recordQuoteResponse({ repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, quoteId: text(form, "id", 64), response: response as "accepted" | "declined", now: new Date().toISOString() });
  back("/telecom/quotes", res.ok ? "ok" : "error", res.ok ? (response === "accepted" ? "Recorded: the customer wants to proceed. You can now refer them to the provider." : "Recorded: the customer declined.") : res.error);
}

export async function resendQuoteAction(form: FormData): Promise<void> {
  const who = await actor(false);
  const db = getSupabaseAdmin();
  const repo = createSupabaseTelecomRepo(db);
  const id = text(form, "id", 64);
  const q = await repo.getQuote(id);
  const res = await resendQuote({
    repo, actor: who, quoteId: id, now: new Date().toISOString(), render: renderQuotePdf,
    checkRecipient: async (email) => ((await isEmailSuppressed(email)) ? "This customer has unsubscribed or is on the do-not-contact list, so no email was sent." : null),
    unsubscribeUrl: async (email) => `${getSiteUrl()}/unsubscribe/${await createUnsubscribeToken(email, null)}`,
    siteUrl: getSiteUrl(),
    send: (m) => sendLeadgenEmail(db, {
      clientId: null, leadId: q?.leadId ?? null, toEmail: m.to, toName: m.toName, subject: m.subject, body: m.body, html: m.html, text: m.body, sentBy: who.id, clientVisible: false,
      requestKey: m.requestKey, attachments: [{ filename: m.filename, content: m.pdf }],
    }),
  });
  back("/telecom/quotes", res.ok ? "ok" : "error", res.ok ? "Quotation re-sent to the customer." : res.error);
}

export async function recordFollowUpAction(form: FormData): Promise<void> {
  const who = await actor(false);
  const res = await recordFollowUp({ repo: createSupabaseTelecomRepo(getSupabaseAdmin()), actor: who, quoteId: text(form, "id", 64), now: new Date().toISOString() });
  back("/telecom/quotes", res.ok ? "ok" : "error", res.ok ? (res.next ? `Follow-up logged. Next follow-up ${res.next}.` : "Follow-up logged. No further follow-ups are scheduled.") : res.error);
}

// ---- promotions + campaign links (admin only; 404 for everyone else first)
export async function savePromotionAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const id = text(form, "id", 80);
  const dollars = Number(text(form, "amount", 12));
  const list = (k: string) => text(form, k, 400).split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  const promo: Promotion = {
    id, provider: asProvider(form.get("provider")) ?? "rogers", name: text(form, "name", 120), kind: "bill_credit",
    amountCents: Number.isFinite(dollars) ? Math.round(dollars * 100) : 0,
    provinces: list("provinces").map((p) => p.toUpperCase()).filter((p): p is Promotion["provinces"][number] => ["ON", "AB", "BC", "SK", "MB", "QC"].includes(p)),
    planIds: list("planIds"), startsOn: text(form, "startsOn", 10) || null, expiresOn: text(form, "expiresOn", 10) || null,
    eligibility: text(form, "eligibility", 800), eligibilityConfirmed: form.get("confirmed") === "on", active: form.get("active") === "on",
  };
  if (!id) back("/telecom/promotions", "error", "Missing promotion.");
  const problems = validatePromotion(promo);
  if (problems.length) back("/telecom/promotions", "error", problems[0]);
  const db = getSupabaseAdmin();
  const { error } = await db.from("telecom_promotions").upsert({
    id: promo.id, provider: promo.provider, name: promo.name, kind: promo.kind, amount_cents: promo.amountCents, provinces: promo.provinces, plan_ids: promo.planIds,
    starts_on: promo.startsOn, expires_on: promo.expiresOn, eligibility: promo.eligibility, eligibility_confirmed: promo.eligibilityConfirmed, active: promo.active,
    updated_at: new Date().toISOString(), updated_by: who.id,
  });
  if (error) back("/telecom/promotions", "error", "The promotion could not be saved. The promotions table may not be set up yet.");
  await createSupabaseTelecomRepo(db).audit({ actorId: who.id, actorName: who.name, entityType: "promotion", entityId: promo.id, action: "updated", detail: { active: promo.active, confirmed: promo.eligibilityConfirmed } });
  back("/telecom/promotions", "ok", "Promotion saved.");
}

export async function setCampaignLinkAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const campaignId = text(form, "campaignId", 64);
  const provider = text(form, "provider", 10);
  if (!/^[0-9a-f-]{36}$/i.test(campaignId)) back("/telecom/settings", "error", "Choose a campaign.");
  const db = getSupabaseAdmin();
  if (provider === "none") {
    const { error } = await db.from("telecom_campaign_links").delete().eq("campaign_id", campaignId);
    if (error) back("/telecom/settings", "error", "The campaign link could not be removed.");
  } else if (provider === "bell" || provider === "rogers" || provider === "telus") {
    const { error } = await db.from("telecom_campaign_links").upsert({ campaign_id: campaignId, provider, created_by: who.id });
    if (error) back("/telecom/settings", "error", "The campaign could not be linked. The campaign-links table may not be set up yet.");
  } else back("/telecom/settings", "error", "Choose Bell, Rogers, TELUS or none.");
  await createSupabaseTelecomRepo(db).audit({ actorId: who.id, actorName: who.name, entityType: "campaign_link", entityId: campaignId, action: provider === "none" ? "unlinked" : `linked_${provider}` });
  back("/telecom/settings", "ok", provider === "none" ? "Campaign unlinked from Business Telecom." : `Campaign linked to ${provider === "bell" ? "Bell" : provider === "telus" ? "TELUS" : "Rogers"}.`);
}
