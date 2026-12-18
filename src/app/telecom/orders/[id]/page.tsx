import { notFound } from "next/navigation";
import Notice from "@/components/telecom/Notice";
import ProviderLogo from "@/components/telecom/ProviderLogo";
import { PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomUser } from "@/lib/telecom-auth";
import {
  allowedOrderStatuses, canResendEmail, emailDeliveryLabel, ORDER_ACK_DISCLAIMER, ORDER_STATUS_LABELS, ORDER_STATUS_STYLE, ORDER_STATUSES,
  type OrderDetails, type OrderSnapshot, type OrderStatus,
} from "@/lib/telecom/order";
import { resendAdminNoticeAction, resendOrderConfirmationAction, resendPartnerEmailAction, updateOrderStatusAction } from "../../order-actions";

const TRACK: OrderStatus[] = ["order_submitted", "pending_contract", "contract_signed", "installation_scheduled", "service_activated"];

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const access = await requireTelecomUser();
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  // Session client: RLS limits an agent to their own orders.
  const db = await createSupabaseServerClient();
  const { data: o } = await db.from("telecom_orders").select("*").eq("id", id).maybeSingle();
  if (!o) notFound();
  const { data: events } = await db.from("telecom_order_events").select("status, note, actor_name, created_at").eq("order_id", id).order("created_at", { ascending: true });
  const admin = getSupabaseAdmin();
  const { data: ack } = o.ack_email_id ? await admin.from("leadgen_emails").select("status, delivered_at, opened_at").eq("id", o.ack_email_id as string).maybeSingle() : { data: null };
  const { data: partnerMail } = o.forward_email_id ? await admin.from("leadgen_emails").select("status, delivered_at, opened_at").eq("id", o.forward_email_id as string).maybeSingle() : { data: null };
  const { data: adminMail } = o.admin_notify_email_id ? await admin.from("leadgen_emails").select("status, delivered_at, opened_at").eq("id", o.admin_notify_email_id as string).maybeSingle() : { data: null };
  const { data: user } = await admin.from("leadgen_users").select("full_name, email").eq("id", o.submitted_by as string).maybeSingle();
  const d = o.details as OrderDetails;
  const s = o.snapshot as OrderSnapshot;
  const status = o.status as OrderStatus;
  const isAdmin = access.level === "admin";
  const next = allowedOrderStatuses(status);
  const provider = o.provider as "bell" | "rogers";
  const isTest = o.is_test === true;
  const ackLabel = emailDeliveryLabel(ack);
  const partnerLabel = o.forwarded_at ? emailDeliveryLabel(partnerMail ?? { status: "sent" }) : "Not sent";
  const adminLabel = o.admin_notified_at ? emailDeliveryLabel(adminMail ?? { status: "sent" }) : "Not sent";
  const sentToPartner = !isTest && !!o.forwarded_at && !canResendEmail(partnerLabel);
  const rows: [string, string][] = [
    ["Owner's full name", d.ownerName], ...(s.residential ? [] : [["Legal business name", d.legalBusinessName] as [string, string]]), ["Customer email", d.customerEmail], ["Contact number", d.contactNumber],
    ["Service address", `${d.serviceAddress}${d.unitOrFloor ? `, Unit/Floor ${d.unitOrFloor}` : ""}`], ...(s.residential ? [] : [["Business address", d.businessAddressSame ? "Same as service address" : d.businessAddress] as [string, string]]),
    ["Site contact", `${d.siteContactName} (${d.siteContactNumber})`], ["Province / postal code", `${d.province} ${d.postalCode}`], ["Additional notes", d.notes || "None"],
  ];
  return (
    <>
      <PageHeader title={`Order ${o.ref}`} subtitle={`Submitted ${(o.submitted_at as string).slice(0, 10)} by ${(user?.full_name as string) || (user?.email as string) || "agent"} · quotation ${s.quoteRef}`}>
        <span className="flex items-center gap-3"><ProviderLogo provider={provider} showName xfinity={s.residential === true} /><span className={`rounded px-2 py-1 text-xs font-semibold ${ORDER_STATUS_STYLE[status]}`}>{ORDER_STATUS_LABELS[status]}</span>{isTest && <span className="rounded bg-amber-200 px-2 py-1 text-xs font-bold text-amber-900">TEST ORDER</span>}</span>
      </PageHeader>
      <Notice ok={sp.ok} error={sp.error} />
      <div data-sarsh-status className={`mb-4 rounded-lg border-2 p-3 text-sm font-semibold ${isTest ? "border-amber-500 bg-amber-50 text-amber-900" : sentToPartner ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-amber-500 bg-amber-50 text-amber-900"}`}>
        {isTest ? "Test order - not sent to Sarsh Solutions" : sentToPartner ? `Sent to Sarsh Solutions · ${(o.forwarded_at as string).slice(0, 10)} · ${partnerLabel}` : o.forwarded_at ? `Sent to Sarsh Solutions, but the email shows as ${partnerLabel.toLowerCase()} - resend below` : "Not yet sent to Sarsh Solutions - resend below"}
      </div>
      <p className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">{ORDER_ACK_DISCLAIMER}</p>

      <ol className="mb-6 flex flex-wrap gap-2" aria-label="Order tracking">
        {TRACK.map((t) => {
          const reached = (events ?? []).some((e) => e.status === t);
          return <li key={t} className={`rounded-full border px-3 py-1 text-xs ${status === t ? "border-slate-900 bg-slate-900 text-white" : reached ? "border-green-600 bg-green-50 text-green-800" : "text-slate-500"}`}>{ORDER_STATUS_LABELS[t]}</li>;
        })}
        {status === "order_cancelled" && <li className="rounded-full border border-red-600 bg-red-50 px-3 py-1 text-xs text-red-800">{ORDER_STATUS_LABELS.order_cancelled}</li>}
      </ol>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border bg-white p-4">
          <h2 className="mb-2 text-sm font-semibold">Order details</h2>
          <dl className="space-y-1.5 text-sm">{rows.map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
        </section>
        <section className="rounded-xl border bg-white p-4">
          <h2 className="mb-2 text-sm font-semibold">Selected service and plan</h2>
          <div className="text-sm font-medium">{s.serviceSummary}</div>
          {s.lines.map((l) => <div key={l.label} className="flex justify-between text-sm"><span>{l.label} × {l.qty}</span><span className="tabular-nums">{l.total}</span></div>)}
          {s.discounts.map((x) => <div key={x.label} className="flex justify-between text-sm text-green-700"><span>{x.label}</span><span className="tabular-nums">{x.amount}</span></div>)}
          <div className="mt-1 flex justify-between border-t pt-1 text-sm"><span>Monthly price (before tax)</span><span className="tabular-nums">{s.subtotal}</span></div>
          {s.taxes.map((t) => <div key={t.name} className="flex justify-between text-sm text-slate-600"><span>{t.name}</span><span className="tabular-nums">{t.amount}</span></div>)}
          <div className="flex justify-between border-t pt-1 font-bold"><span>Monthly total (after tax)</span><span className="tabular-nums">{s.monthlyTotal}</span></div>
          {s.term && <div className="mt-1 text-xs text-slate-600">{s.term}</div>}
          {s.credits.map((c) => <div key={c} className="mt-2 rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{c}</div>)}
        </section>

        <section className="rounded-xl border bg-white p-4 lg:col-span-2" data-order-notifications>
          <h2 className="mb-1 text-sm font-semibold">Order notifications</h2>
          <p className="mb-3 text-xs text-slate-600">Three separate emails are sent when an order is submitted. Each is tracked on its own and can be re-sent if it did not go out.</p>
          <div className="grid gap-3 md:grid-cols-3">
            {([
              { key: "customer", title: "1. Customer acknowledgement", to: d.customerEmail, label: ackLabel, at: o.ack_sent_at as string | null, err: o.ack_error as string | null, action: resendOrderConfirmationAction, blocked: null as string | null },
              { key: "partner", title: "2. Sarsh Solutions (Mr. Singh)", to: "the configured partner address", label: isTest ? "Not sent (test order)" : partnerLabel, at: o.forwarded_at as string | null, err: o.forward_error as string | null, action: resendPartnerEmailAction, blocked: isTest ? "Test orders are never sent to Sarsh Solutions." : null },
              { key: "admin", title: "3. Winsalot administrator", to: "active Winsalot administrators", label: adminLabel, at: o.admin_notified_at as string | null, err: o.admin_notify_error as string | null, action: resendAdminNoticeAction, blocked: null as string | null },
            ]).map((n) => {
              const showResend = status !== "order_cancelled" && !n.blocked && (n.key === "customer" || canResendEmail(n.label));
              return (
                <div key={n.key} data-notification={n.key} className="rounded-lg border p-3 text-sm">
                  <div className="font-semibold">{n.title}</div>
                  <div className="text-xs text-slate-500">To: {n.to}</div>
                  <div className="mt-1">Status: <b className={n.label === "Failed" || n.label === "Bounced" || n.label === "Not sent" ? "text-amber-800" : "text-emerald-800"}>{n.label}</b>{n.at ? ` · ${n.at.slice(0, 10)}` : ""}</div>
                  {n.err && <p className="mt-1 text-xs text-amber-800">{n.err}</p>}
                  {n.blocked && <p className="mt-1 text-xs text-slate-600">{n.blocked}</p>}
                  {showResend && (
                    <form action={n.action} className="mt-2"><input type="hidden" name="id" value={id} />
                      <button className="rounded border px-3 py-1 text-sm">{n.label === "Not sent" ? "Send email" : n.key === "customer" ? "Resend email" : "Resend failed email"}</button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {isAdmin && next.length > 0 && (
        <section className="mt-6 rounded-xl border bg-white p-4">
          <h2 className="mb-2 text-sm font-semibold">Update order status</h2>
          <form action={updateOrderStatusAction} className="flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={id} />
            <select name="status" className="rounded border px-2 py-1 text-sm">{ORDER_STATUSES.filter((x) => next.includes(x)).map((x) => <option key={x} value={x}>{ORDER_STATUS_LABELS[x]}</option>)}</select>
            <input name="note" placeholder="Note (required to cancel)" className="min-w-64 rounded border px-2 py-1 text-sm" />
            <button className="rounded bg-slate-900 px-3 py-1 text-sm text-white">Update status</button>
          </form>
          <p className="mt-2 text-xs text-slate-500">Order status is separate from commission. Commission eligibility follows the partner referral milestones on Partner Submissions and the Commission Dashboard.</p>
        </section>
      )}

      <section className="mt-6 rounded-xl border bg-white p-4">
        <h2 className="mb-2 text-sm font-semibold">History</h2>
        <ul className="space-y-1 text-sm">
          {(events ?? []).map((e, i) => <li key={i}><b>{ORDER_STATUS_LABELS[e.status as OrderStatus]}</b> · {(e.created_at as string).slice(0, 16).replace("T", " ")} · {(e.actor_name as string) ?? ""}{e.note ? ` · ${e.note as string}` : ""}</li>)}
        </ul>
      </section>
    </>
  );
}
