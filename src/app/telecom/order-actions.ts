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
import { forwardOrderToPartner, resendOrderConfirmation, submitOrder, updateOrderStatus, type AckSender } from "@/lib/telecom/order-workflow";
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

export type OrderActionResult = { ok: true; id: string; ref: string; emailed: boolean; emailNote: string | null } | { ok: false; error: string };

// Called from the client OrderForm review screen.
export async function submitOrderAction(quoteId: string, form: unknown): Promise<OrderActionResult> {
  const who = await actor(false);
  if (typeof quoteId !== "string" || !/^[0-9a-f-]{36}$/i.test(quoteId) || typeof form !== "object" || form === null) return { ok: false, error: "The order could not be read." };
  const db = getSupabaseAdmin();
  const repo = createSupabaseOrderRepo(db);
  const q = await repo.getQuote(quoteId);
  try {
    const res = await submitOrder({ repo, actor: who, quoteId, form: form as Record<string, unknown>, now: new Date().toISOString(), ack: ackSender(db, who, q?.leadId ?? null) });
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

export async function forwardOrderAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const db = getSupabaseAdmin();
  const id = text(form, "id", 64);
  const res = await forwardOrderToPartner({
    repo: createSupabaseOrderRepo(db), actor: who, orderId: id, now: new Date().toISOString(), render: renderQuotePdf,
    send: (m) => sendLeadgenEmail(db, { clientId: null, toEmail: m.to, toName: m.toName, subject: m.subject, body: m.body, sentBy: who.id, clientVisible: false, requestKey: m.requestKey, attachments: [{ filename: m.filename, content: m.pdf }] }),
  });
  back(`/telecom/orders/${id}`, res.ok ? "ok" : "error", res.ok ? `Order forwarded to ${res.to}.` : res.error);
}

export async function updateOrderStatusAction(form: FormData): Promise<void> {
  const who = await actor(true);
  const id = text(form, "id", 64);
  const to = text(form, "status", 30);
  if (!isOrderStatus(to)) back(`/telecom/orders/${id}`, "error", "Unknown status.");
  const res = await updateOrderStatus({ repo: createSupabaseOrderRepo(getSupabaseAdmin()), actor: who, orderId: id, to: to as Parameters<typeof updateOrderStatus>[0]["to"], note: text(form, "note") });
  back(`/telecom/orders/${id}`, res.ok ? "ok" : "error", res.ok ? "Order status updated." : res.error);
}
