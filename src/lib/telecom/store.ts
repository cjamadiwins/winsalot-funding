import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProviderKey } from "./catalogue";
import { DEFAULT_PARTNER_SETTINGS, type PartnerSettings } from "./partner";
import type { PartnerCommissionConfig, PartnerPayment, PartnerSale } from "./partner-commission";
import type { QuoteDocument } from "./quote-document";
import { nextQuoteStatus, type QuoteStatus } from "./quote-engine";
import type { SubmissionDraft, SubmissionStatus } from "./submission";
import type { AuditEntry, QuoteRow, ReferralRow, TelecomRepo } from "./workflow";

// Supabase implementation of the telecom workflow repo. Constructed ONLY by
// server actions AFTER they have authorised the caller (requireTelecomUser /
// requireTelecomAdmin) and passed the service-role client, because several
// steps (dedupe keys across agents, quote status after sending) legitimately
// span rows an agent's own RLS view cannot see. Table RLS remains the
// backstop for every direct, session-scoped read (pages use those).
type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

function check(error: { message: string } | null, what: string): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

function mapQuote(r: Row): QuoteRow {
  return {
    id: r.id as string, ref: r.ref as string, document: r.document as QuoteDocument, status: r.status as QuoteStatus,
    createdBy: r.created_by as string, sentAt: str(r.sent_at), emailId: str(r.email_id),
    followUpsDone: (r.follow_ups_done as number) ?? 0, leadId: str(r.lead_id),
  };
}

function mapReferral(r: Row, quoteRef: string): ReferralRow {
  return {
    id: r.id as string, ref: r.ref as string, provider: r.provider as ProviderKey, quoteId: r.quote_id as string, quoteRef,
    draft: r.draft as SubmissionDraft, status: r.status as SubmissionStatus, createdBy: r.created_by as string,
    approvedBy: str(r.approved_by), approvedAt: str(r.approved_at), consentRecordedAt: str(r.consent_recorded_at),
    sentAt: str(r.sent_at), emailId: str(r.email_id), submittedOn: str(r.submitted_on), saleConfirmedOn: str(r.sale_confirmed_on),
    installedOn: str(r.installed_on), commissionPaidOn: str(r.commission_paid_on),
  };
}

const PATCH_COLUMNS: Record<string, string> = {
  status: "status", approvedBy: "approved_by", approvedAt: "approved_at", rejectionReason: "rejection_reason",
  sentAt: "sent_at", sentBy: "sent_by", emailId: "email_id", submittedOn: "submitted_on",
  saleConfirmedOn: "sale_confirmed_on", installedOn: "installed_on", commissionPaidOn: "commission_paid_on",
};

export function createSupabaseTelecomRepo(db: SupabaseClient): TelecomRepo {
  async function quoteRefs(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!ids.length) return out;
    const { data, error } = await db.from("telecom_quotes").select("id, ref").in("id", ids);
    check(error, "quote lookup");
    for (const q of data ?? []) out.set(q.id as string, q.ref as string);
    return out;
  }
  return {
    async getQuote(id) {
      const { data, error } = await db.from("telecom_quotes").select("*").eq("id", id).maybeSingle();
      check(error, "quote lookup");
      return data ? mapQuote(data) : null;
    },
    async markQuoteSent(id, p) {
      const { error } = await db.from("telecom_quotes").update({
        status: "sent", sent_at: p.sentAt, email_id: p.emailId, valid_until: p.validUntil, next_follow_up_on: p.nextFollowUpOn, updated_at: p.sentAt,
      }).eq("id", id).eq("status", "draft");
      check(error, "quote update");
    },
    async markQuoteResent(id, p) {
      const { error } = await db.from("telecom_quotes").update({ email_id: p.emailId, updated_at: p.at }).eq("id", id).in("status", ["sent", "delivered", "opened"]);
      check(error, "quote resend");
    },
    async countQuoteResends(id) {
      const { count, error } = await db.from("telecom_audit_log").select("id", { count: "exact", head: true }).eq("entity_type", "quote").eq("entity_id", id).eq("action", "resent");
      check(error, "resend count");
      return count ?? 0;
    },
    async recordQuoteOutcome(id, p) {
      const { error } = await db.from("telecom_quotes").update({ status: p.status, next_follow_up_on: null, updated_at: p.at }).eq("id", id).in("status", ["sent", "delivered", "opened"]);
      check(error, "quote response");
    },
    async recordQuoteFollowUp(id, p) {
      const { error } = await db.from("telecom_quotes").update({ follow_ups_done: p.followUpsDone, next_follow_up_on: p.nextFollowUpOn, updated_at: p.at }).eq("id", id);
      check(error, "quote follow-up");
    },
    async getReferral(id) {
      const { data, error } = await db.from("telecom_referrals").select("*").eq("id", id).maybeSingle();
      check(error, "referral lookup");
      if (!data) return null;
      return mapReferral(data, (await quoteRefs([data.quote_id as string])).get(data.quote_id as string) ?? "");
    },
    async listReferrals() {
      const { data, error } = await db.from("telecom_referrals").select("*").order("created_at", { ascending: false }).limit(2000);
      check(error, "referral list");
      const refs = await quoteRefs([...new Set((data ?? []).map((r) => r.quote_id as string))]);
      return (data ?? []).map((r) => mapReferral(r, refs.get(r.quote_id as string) ?? ""));
    },
    async findKeyOwners(keys) {
      if (!keys.length) return [];
      const { data, error } = await db.from("telecom_referral_keys").select("dedupe_key, referral_id").in("dedupe_key", keys);
      check(error, "duplicate check");
      const ids = [...new Set((data ?? []).map((k) => k.referral_id as string))];
      const refs = new Map<string, string>();
      if (ids.length) {
        const { data: rs, error: e2 } = await db.from("telecom_referrals").select("id, ref").in("id", ids);
        check(e2, "duplicate check");
        for (const r of rs ?? []) refs.set(r.id as string, r.ref as string);
      }
      return (data ?? []).map((k) => ({ key: k.dedupe_key as string, referralRef: refs.get(k.referral_id as string) ?? "an existing referral" }));
    },
    async insertReferral(a) {
      const { data, error } = await db.from("telecom_referrals").insert({
        provider: a.provider, quote_id: a.quoteId, draft: a.draft, status: "draft", consent_recorded_at: a.consentRecordedAt, created_by: a.createdBy,
      }).select("id, ref").single();
      check(error, "referral insert");
      return { id: data!.id as string, ref: data!.ref as string };
    },
    async insertKeys(referralId, keys) {
      const { error } = await db.from("telecom_referral_keys").insert(keys.map((k) => ({ dedupe_key: k, referral_id: referralId })));
      if (error?.code === "23505") return "conflict";
      check(error, "duplicate keys");
      return "ok";
    },
    async releaseKeys(referralId) {
      const { error } = await db.from("telecom_referral_keys").delete().eq("referral_id", referralId);
      check(error, "release keys");
    },
    async patchReferral(id, patch) {
      const row: Row = { updated_at: new Date().toISOString() };
      for (const [k, v] of Object.entries(patch)) if (PATCH_COLUMNS[k]) row[PATCH_COLUMNS[k]] = v;
      const { error } = await db.from("telecom_referrals").update(row).eq("id", id);
      check(error, "referral update");
    },
    async getPartnerSettings(): Promise<PartnerSettings> {
      const { data, error } = await db.from("telecom_settings").select("*").eq("id", true).maybeSingle();
      check(error, "partner settings");
      if (!data) return DEFAULT_PARTNER_SETTINGS;
      return {
        partnerName: (data.partner_name as string) || DEFAULT_PARTNER_SETTINGS.partnerName,
        partnerTitle: DEFAULT_PARTNER_SETTINGS.partnerTitle,
        company: (data.partner_company as string) || DEFAULT_PARTNER_SETTINGS.company,
        emailByProvider: { bell: str(data.partner_email_bell), rogers: str(data.partner_email_rogers), telus: null, telusmobility: null },
      };
    },
    async savePartnerSettings(s, actorId) {
      const { error } = await db.from("telecom_settings").update({
        partner_email_bell: s.bell, partner_email_rogers: s.rogers, updated_at: new Date().toISOString(), updated_by: actorId,
      }).eq("id", true);
      check(error, "save partner settings");
    },
    async confirmCommissionSale(a) {
      // One commission sale per referral: never double-count a confirmation.
      const { data: existing, error: e1 } = await db.from("telecom_commission_sales").select("id").eq("referral_id", a.referralId).maybeSingle();
      check(e1, "commission sale lookup");
      if (existing) return;
      const { error } = await db.from("telecom_commission_sales").insert({
        provider: a.provider, referral_id: a.referralId, status: "confirmed", confirmed_on: a.confirmedOn, updated_by: a.actorId,
      });
      check(error, "commission sale");
    },
    async addPayment(a) {
      const { error } = await db.from("telecom_commission_payments").insert({
        provider: a.provider, received_on: a.receivedOn, for_month: a.forMonth, amount_cents: a.amountCents,
        statement_ref: a.statementRef, note: a.note, created_by: a.actorId,
      });
      check(error, "commission payment");
    },
    async saveCommissionConfig(c: PartnerCommissionConfig, actorId) {
      const { error } = await db.from("telecom_commission_settings").upsert({
        provider: c.provider, base_cents: c.baseCents, method: c.method, tiers: c.tiers, confirmed_by_partner: c.confirmedByPartner,
        updated_at: new Date().toISOString(), updated_by: actorId,
      });
      check(error, "commission settings");
    },
    async cancelCommissionSale(a) {
      const { error } = await db.from("telecom_commission_sales").update({
        status: "cancelled", cancelled_on: a.cancelledOn, adjustment_cents: a.adjustmentCents, adjustment_note: a.note,
        updated_at: new Date().toISOString(), updated_by: a.actorId,
      }).eq("id", a.saleId);
      check(error, "cancel commission sale");
    },
    async audit(e: AuditEntry) {
      const { error } = await db.from("telecom_audit_log").insert({
        actor_id: e.actorId, actor_name: e.actorName, entity_type: e.entityType, entity_id: e.entityId, action: e.action, detail: e.detail ?? null,
      });
      check(error, "audit log");
    },
  };
}

// Creates the quote row (ref comes from the database sequence), then freezes
// the final document - including that ref - into it.
export async function createQuoteRecord(db: SupabaseClient, a: {
  province: string; mode: string; customerEmail: string; createdBy: string; leadId?: string | null;
  buildDocument: (ref: string) => QuoteDocument;
}): Promise<{ id: string; ref: string; document: QuoteDocument }> {
  const placeholder = a.buildDocument("PENDING");
  const { data, error } = await db.from("telecom_quotes").insert({
    province: a.province, mode: a.mode, customer_email: a.customerEmail, document: placeholder, status: "draft", created_by: a.createdBy, lead_id: a.leadId ?? null,
  }).select("id, ref").single();
  check(error, "quote insert");
  const ref = data!.ref as string;
  const document = a.buildDocument(ref);
  const { error: e2 } = await db.from("telecom_quotes").update({ document, updated_at: new Date().toISOString() }).eq("id", data!.id as string);
  check(e2, "quote document");
  return { id: data!.id as string, ref, document };
}

// Pull delivery/open tracking from the existing email log (leadgen_emails,
// written by the existing Resend webhook) into the telecom quote statuses.
// Pull-based on purpose: the existing webhook is left untouched.
export async function syncQuoteEmailStatuses(db: SupabaseClient): Promise<void> {
  const { data: quotes } = await db.from("telecom_quotes").select("id, status, email_id").in("status", ["sent", "delivered"]).not("email_id", "is", null).limit(200);
  if (!quotes?.length) return;
  const { data: emails } = await db.from("leadgen_emails").select("id, status, opened_at, delivered_at").in("id", quotes.map((q) => q.email_id as string));
  const byId = new Map((emails ?? []).map((e) => [e.id as string, e]));
  for (const q of quotes) {
    const e = byId.get(q.email_id as string);
    if (!e) continue;
    const incoming: QuoteStatus | null = e.opened_at || e.status === "opened" || e.status === "clicked" ? "opened" : e.delivered_at || e.status === "delivered" ? "delivered" : null;
    if (!incoming) continue;
    const next = nextQuoteStatus(q.status as QuoteStatus, incoming);
    if (next !== q.status) await db.from("telecom_quotes").update({ status: next, updated_at: new Date().toISOString() }).eq("id", q.id as string);
  }
}

// Admin-only commission ledger rows -> pure-module inputs.
export function mapCommissionSales(rows: Row[]): PartnerSale[] {
  return rows.map((r) => ({
    id: r.id as string, provider: r.provider as ProviderKey, status: r.status as PartnerSale["status"],
    confirmedOn: str(r.confirmed_on), adjustmentCents: (r.adjustment_cents as number) ?? 0,
  }));
}
export function mapCommissionPayments(rows: Row[]): PartnerPayment[] {
  return rows.map((r) => ({
    id: r.id as string, provider: r.provider as ProviderKey, receivedOn: r.received_on as string, forMonth: r.for_month as string,
    amountCents: r.amount_cents as number, statementRef: str(r.statement_ref),
  }));
}
export function mapCommissionConfig(r: Row | null): PartnerCommissionConfig | null {
  if (!r) return null;
  return {
    provider: r.provider as ProviderKey, baseCents: r.base_cents as number, method: r.method as PartnerCommissionConfig["method"],
    tiers: r.tiers as PartnerCommissionConfig["tiers"], confirmedByPartner: r.confirmed_by_partner === true,
  };
}
