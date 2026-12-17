"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createUnsubscribeToken, isEmailSuppressed } from "@/lib/crm-email-suppression";
import { sendLeadgenEmail } from "@/lib/leadgen-email";
import { getSiteUrl } from "@/lib/site-url";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomAdmin, requireTelecomUser } from "@/lib/telecom-auth";
import { isOrderStatus } from "@/lib/telecom/order";
import { createSupabaseOrderRepo } from "@/lib/telecom/order-store";
import { resendAdminNotice, resendOrderConfirmation, resendOrderToPartner, submitOrder, updateOrderStatus, type AckSender, type AdminSender, type PartnerSender } from "@/lib/telecom/order-workflow";
import { renderQuotePdf } from "@/lib/telecom/quote-pdf";
import type { Actor } from "@/lib/telecom/workflow";

// Every action authorises first (feature flag + role), then runs the tested
// workflow. Admin-only operations call requireTelecomAdmin(), which 404s
// agents before anything is read or written; the workflow re-checks the level.
async function actor(admin: boolean): Promise<Actor> {
  const access = admin ? await requireTelecomAdmin() : await requireTelecomUser();
  return { id: access.user.id, name: access.user.full_name || access.user.email, level: access.level };
}
const text = (f: FormData, k: string, max = 300): string => (typeof f.get(k) === "string" ? (f.get(k) as string).trim().slice(0, max) : "");

function back(path: string, kind: "ok" | "error", message: string): never {
  revalidatePath("/telecom", "layout");
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}`);
}

// Customer acknowledgement through the existing branded email + delivery
// tracking (sendLeadgenEmail), with the existing consent controls.
function ackSender(db: ReturnType<typeof getSupabaseAdmin>, who: Actor, leadId: string | null): AckSender {
  return {
    checkRecipient: async (email) => ((await isEmailSuppressed(email)) ? "This customer has unsubscribed or is on the do-not-contact list, so no confirmation email was sent." : null),
    unsubscribeUrl: async (email) => `${getSiteUrl()}/unsubscribe/${await createUnsubscribeToken(email, null)}`,
    siteUrl: getSiteUrl(),
    send: (m) => sendLeadgenEmail(db, { clientId: null, leadId, toEmail: m.to, toName: m.toName, subject: m.subject, body: m.body, html: m.html, text: m.body, sentBy: who.id, clientVisible: false, requestKey: m.requestKey }),
  };
}

// The complete order email to Sarsh Solutions (Mr. Singh) at the existing
// configured partner address, with the quotation PDF, through the existing
// delivery-tracked email layer. No new service.
function partnerSender(db: ReturnType<typeof getSupabaseAdmin>, who: Actor): PartnerSender {
  return {
    siteUrl: getSiteUrl(),
    render: renderQuotePdf,
    send: (m) => sendLeadgenEmail(db, { clientId: null, toEmail: m.to, toName: m.toName, subject: m.subject, body: m.body, html: m.html, text: m.body, sentBy: who.id, clientVisible: false, requestKey: m.requestKey, attachments: [{ filename: m.filename, content: m.pdf }] }),
  };
}

// Internal notice to every active Winsalot admin. One request key per admin so a
// retry never duplicates one that already went out; the first email id is kept
// on the order for delivery tracking.
function adminSender(db: ReturnType<typeof getSupabaseAdmin>, who: Actor): AdminSender {
  return {
    siteUrl: getSiteUrl(),
    send: async (m) => {
      const { data: admins } = await db.from("leadgen_users").select("id, full_name, email").eq("role", "admin").eq("active", true);
      const list = ((admins ?? []) as { id: string; full_name: string | null; email: string | null }[]).filter((a) => !!a.email);
      if (!list.length) return { emailId: "", error: "no active administrator email address" };
      let first = "";
      let duplicates = 0;
      const errors: string[] = [];
      for (const a of list) {
        const r = await sendLeadgenEmail(db, { clientId: null, toEmail: a.email!, toName: a.full_name || a.email!, subject: m.subject, body: m.body, text: m.body, sentBy: who.id, clientVisible: false, requestKey: `${m.requestKey}-${a.id}` });
        if (r.duplicate) duplicates += 1;
        else if (r.error || !r.emailId) errors.push(r.error ?? "unknown error");
        else if (!first) first = r.emailId;
      }
      if (first) return { emailId: first };
      if (duplicates === list.length) return { emailId: "", duplicate: true };
      return { emailId: "", error: errors[0] ?? "unknown error" };
    },
  };
}

export type OrderActionResult =
  | ({ ok: true } & { id: string; ref: string; isTest: boolean; emailed: boolean; emailNote: string | null; partnerSent: boolean; partnerNote: string | null; adminNotified: boolean; adminNote: string | null })
  | { ok: false; error: string };

// Called from the client OrderForm review screen.
// testMode is honoured for admins only (the workflow refuses it otherwise).
export async function submitOrderAction(quoteId: string, form: unknown, testMode = false): Promise<OrderActionResult> {
  const who = await actor(false);
  if (typeof quoteId !== "string" || !/^[0-9a-f-]{36}$/i.test(quoteId) || typeof form !== "object" || form === null) return { ok: false, error: "The order could not be read." };
  const db = getSupabaseAdmin();
  const repo = createSupabaseOrderRepo(db);
  const q = await repo.getQuote(quoteId);
  try {
    const res = await submitOrder({ repo, actor: who, quoteId, form: form as Record<string, unknown>, now: new Date().toISOString(), ack: ackSender(db, who, q?.leadId ?? null), partner: partnerSender(db, who), admin: adminSender(db, who), testMode: testMode === true });
    revalidatePath("/telecom", "layout");
    return res;
  } catch {
    return { ok: false, error: "The order could not be saved. The orders table may not be set up yet." };
  }
}

export async function resendOrderConfirmationAction(form: FormData): Promise<void> {
  const who = await actor(false);
  const db = getSupabaseAdmin();
  const repo = createSupabaseOrderRepo(db);
  const id = text(form, "id", 64);
  const o = await repo.getOrder(id);
  const res = await resendOrderConfirmation({ repo, actor: who, orderId: id, now: new Date().toISOString(), ack: ackSender(db, who, o?.leadId ?? null) });
  back(`/telecom/orders/${id}`, res.ok ? "ok" : "error", res.ok ? "Confirmation email re-sent to the customer." : res.error);
}

// Re-sends the order email to Sarsh Solutions. Only when it never went out or
// failed / bounced; the owner or an admin may do this. A test order never sends.
export async function resendPartnerEmailAction(form: FormData): Promise<void> {
  const who = await actor(false);
  const id = text(form, "id", 64);
  const res = await resendOrderToPartner({ repo: createSupabaseOrderRepo(getSupabaseAdmin()), actor: who, orderId: id, now: new Date().toISOString(), partner: partnerSender(getSupabaseAdmin(), who) });
  back(`/telecom/orders/${id}`, res.ok ? "ok" : "error", res.ok ? `Order email sent to ${res.to}.` : res.error);
}

export async function resendAdminNoticeAction(form: FormData): Promise<void> {
  const who = await actor(false);
  const id = text(form, "id", 64);
  const res = await resendAdminNotice({ repo: createSupabaseOrderRepo(getSupabaseAdmin()), actor: who, orderId: id, now: new Date().toISOString(), admin: adminSender(getSupabaseAdmin(), who) });
  back(`/telecom/orders/${id}`, res.ok ? "ok" : "error", res.ok ? "Administrator notice re-sent." : res.error);
}

export async function updateOrderStatusAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const id = text(form, "id", 64);
  const to = text(form, "status", 30);
  if (!isOrderStatus(to)) back(`/telecom/orders/${id}`, "error", "Unknown status.");
  const res = await updateOrderStatus({ repo: createSupabaseOrderRepo(getSupabaseAdmin()), actor: who, orderId: id, to: to as Parameters<typeof updateOrderStatus>[0]["to"], note: text(form, "note") });
  back(`/telecom/orders/${id}`, res.ok ? "ok" : "error", res.ok ? "Order status updated." : res.error);
}
