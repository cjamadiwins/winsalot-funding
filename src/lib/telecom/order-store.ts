import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProviderKey } from "./catalogue";
import { DEFAULT_PARTNER_SETTINGS, type PartnerSettings } from "./partner";
import { createSupabaseTelecomRepo } from "./store";
import type { OrderDetails, OrderSnapshot, OrderStatus } from "./order";
import type { OrderRepo, OrderRow } from "./order-workflow";

// Supabase implementation of the order repo. Built ONLY by server actions
// after they authorised the caller, with the service-role client (duplicate
// keys and later status changes legitimately span rows an agent's own RLS view
// cannot see). Pages read orders through the session client so RLS applies.
type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
function check(error: { message: string } | null, what: string): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

export function mapOrder(r: Row, submittedByName = ""): OrderRow {
  return {
    id: r.id as string, ref: r.ref as string, provider: r.provider as ProviderKey, quoteId: r.quote_id as string, leadId: str(r.lead_id),
    details: r.details as OrderDetails, snapshot: r.snapshot as OrderSnapshot, status: r.status as OrderStatus,
    submittedBy: r.submitted_by as string, submittedByName, submittedAt: r.submitted_at as string,
    isTest: r.is_test === true,
    ackEmailId: str(r.ack_email_id), ackSentAt: str(r.ack_sent_at), ackError: str(r.ack_error),
    forwardedAt: str(r.forwarded_at), forwardEmailId: str(r.forward_email_id), forwardError: str(r.forward_error),
    adminNotifiedAt: str(r.admin_notified_at), adminNotifyEmailId: str(r.admin_notify_email_id), adminNotifyError: str(r.admin_notify_error),
  };
}

const PATCH_COLUMNS: Record<string, string> = {
  status: "status", ackEmailId: "ack_email_id", ackSentAt: "ack_sent_at", ackError: "ack_error",
  forwardedAt: "forwarded_at", forwardedBy: "forwarded_by", forwardEmailId: "forward_email_id", forwardError: "forward_error", cancelledReason: "cancelled_reason",
  adminNotifiedAt: "admin_notified_at", adminNotifyEmailId: "admin_notify_email_id", adminNotifyError: "admin_notify_error",
};

async function userName(db: SupabaseClient, id: string): Promise<string> {
  const { data } = await db.from("leadgen_users").select("full_name, email").eq("id", id).maybeSingle();
  return (data?.full_name as string) || (data?.email as string) || "Agent";
}

export function createSupabaseOrderRepo(db: SupabaseClient): OrderRepo {
  const base = createSupabaseTelecomRepo(db);
  return {
    getQuote: (id) => base.getQuote(id),
    audit: (e) => base.audit(e),
    async getOrder(id) {
      const { data, error } = await db.from("telecom_orders").select("*").eq("id", id).maybeSingle();
      check(error, "order lookup");
      return data ? mapOrder(data, await userName(db, data.submitted_by as string)) : null;
    },
    async findKeyOwners(keys) {
      if (!keys.length) return [];
      const { data, error } = await db.from("telecom_order_keys").select("dedupe_key, order_id").in("dedupe_key", keys);
      check(error, "duplicate check");
      const ids = [...new Set((data ?? []).map((k) => k.order_id as string))];
      const refs = new Map<string, string>();
      if (ids.length) {
        const { data: rs, error: e2 } = await db.from("telecom_orders").select("id, ref").in("id", ids);
        check(e2, "duplicate check");
        for (const r of rs ?? []) refs.set(r.id as string, r.ref as string);
      }
      return (data ?? []).map((k) => ({ key: k.dedupe_key as string, orderRef: refs.get(k.order_id as string) ?? "an existing order" }));
    },
    async insertOrder(a) {
      const { data, error } = await db.from("telecom_orders").insert({
        provider: a.provider, quote_id: a.quoteId, lead_id: a.leadId, customer_email: a.customerEmail, details: a.details, snapshot: a.snapshot, submitted_by: a.submittedBy, is_test: a.isTest,
      }).select("id, ref").single();
      check(error, "order insert");
      return { id: data!.id as string, ref: data!.ref as string };
    },
    async insertKeys(orderId, keys) {
      const { error } = await db.from("telecom_order_keys").insert(keys.map((k) => ({ dedupe_key: k, order_id: orderId })));
      if (error?.code === "23505") return "conflict";
      check(error, "duplicate keys");
      return "ok";
    },
    async releaseKeys(orderId) {
      const { error } = await db.from("telecom_order_keys").delete().eq("order_id", orderId);
      check(error, "release keys");
    },
    async withdrawOrder(orderId, reason) {
      const { error } = await db.from("telecom_orders").update({ status: "order_cancelled", cancelled_reason: reason, updated_at: new Date().toISOString() }).eq("id", orderId);
      check(error, "withdraw order");
      await db.from("telecom_order_keys").delete().eq("order_id", orderId);
    },
    async addEvent(a) {
      const { error } = await db.from("telecom_order_events").insert({ order_id: a.orderId, status: a.status, note: a.note, actor_id: a.actorId, actor_name: a.actorName });
      check(error, "order event");
    },
    async patchOrder(id, patch) {
      const row: Row = { updated_at: new Date().toISOString() };
      for (const [k, v] of Object.entries(patch)) if (PATCH_COLUMNS[k]) row[PATCH_COLUMNS[k]] = v;
      const { error } = await db.from("telecom_orders").update(row).eq("id", id);
      check(error, "order update");
    },
    async getEmailStatus(emailId) {
      const { data } = await db.from("leadgen_emails").select("status, delivered_at, opened_at").eq("id", emailId).maybeSingle();
      return data ?? null;
    },
    async countAudit(entityId, action) {
      const { count, error } = await db.from("telecom_audit_log").select("id", { count: "exact", head: true }).eq("entity_type", "order").eq("entity_id", entityId).eq("action", action);
      check(error, "audit count");
      return count ?? 0;
    },
    async getPartnerSettings(): Promise<PartnerSettings> {
      return (await base.getPartnerSettings()) ?? DEFAULT_PARTNER_SETTINGS;
    },
    // Reuses the existing in-app notification table (same dedupe-while-unread technique as monitoring).
    async notifyAdmins(n) {
      const { data: admins } = await db.from("leadgen_users").select("id").eq("role", "admin").eq("active", true);
      for (const a of (admins ?? []) as { id: string }[]) {
        const { data: existing } = await db.from("leadgen_notifications").select("id").eq("user_id", a.id).eq("link_path", n.linkPath).eq("title", n.title).eq("is_read", false).maybeSingle();
        if (existing) continue;
        await db.from("leadgen_notifications").insert({ user_id: a.id, title: n.title, body: n.body, link_path: n.linkPath });
      }
    },
  };
}
