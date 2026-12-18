import Notice from "@/components/telecom/Notice";
import ProviderLogo from "@/components/telecom/ProviderLogo";
import SubmitOrderButton from "@/components/telecom/SubmitOrderButton";
import { FilterNote, PageHeader } from "@/components/telecom/TelecomPageParts";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { parseProviderFilter } from "@/lib/telecom/config";
import { emailDeliveryLabel, ORDER_STATUS_LABELS, ORDER_STATUS_STYLE, type OrderStatus } from "@/lib/telecom/order";
import type { OrderSnapshot } from "@/lib/telecom/order";

// Orders list. Read through the session client so RLS applies: an agent sees
// only their own orders, an admin sees all.
export default async function Page({ searchParams }: { searchParams: Promise<{ provider?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const filter = parseProviderFilter(sp.provider);
  await requireTelecomUser();
  const db = await createSupabaseServerClient();
  let q = db.from("telecom_orders").select("id, ref, provider, status, submitted_at, submitted_by, details, snapshot, ack_email_id, forwarded_at, forward_email_id, is_test").order("submitted_at", { ascending: false }).limit(200);
  if (filter !== "all") q = q.eq("provider", filter);
  const { data, error } = await q;
  const rows = data ?? [];
  const admin = getSupabaseAdmin();
  const emailIds = rows.flatMap((r) => [r.ack_email_id, r.forward_email_id] as (string | null)[]).filter((x): x is string => !!x);
  const { data: emails } = emailIds.length ? await admin.from("leadgen_emails").select("id, status, delivered_at, opened_at").in("id", emailIds) : { data: [] };
  const emailById = new Map((emails ?? []).map((e) => [e.id as string, e]));
  const userIds = [...new Set(rows.map((r) => r.submitted_by as string))];
  const { data: users } = userIds.length ? await admin.from("leadgen_users").select("id, full_name, email").in("id", userIds) : { data: [] };
  const names = new Map((users ?? []).map((u) => [u.id as string, (u.full_name as string) || (u.email as string)]));
  return (
    <>
      <PageHeader title="Customer Orders" subtitle="Submitted orders, confirmation emails and order tracking">
        <SubmitOrderButton href={`/telecom/orders/new${filter === "all" ? "" : `?provider=${filter}`}`} />
      </PageHeader>
      <Notice ok={sp.ok} error={sp.error} />
      <FilterNote filter={filter} />
      {error && <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Orders are not available yet: the orders table has not been set up.</p>}
      <section className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="px-4 py-2">Order</th><th className="px-4 py-2">Provider</th><th className="px-4 py-2">Business</th><th className="px-4 py-2">Service</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Submitted</th><th className="px-4 py-2">Customer email</th><th className="px-4 py-2">Sarsh Solutions</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="px-4 py-6 text-center text-slate-500">No orders yet.</td></tr>}
            {rows.map((r) => {
              const status = r.status as OrderStatus;
              return (
                <tr key={r.id as string} className="border-t align-top">
                  <td className="px-4 py-2 font-mono text-xs"><a href={`/telecom/orders/${r.id}`} className="font-semibold text-blue-800 underline">{r.ref as string}</a>{r.is_test ? <span className="ml-1 rounded bg-amber-200 px-1 text-[10px] font-bold text-amber-900">TEST</span> : null}</td>
                  <td className="px-4 py-2"><ProviderLogo provider={r.provider as "bell" | "rogers" | "telus"} size="sm" xfinity={(r.snapshot as OrderSnapshot).residential === true} /></td>
                  <td className="px-4 py-2">{(r.details as { legalBusinessName: string; ownerName: string }).legalBusinessName || (r.details as { ownerName: string }).ownerName}</td>
                  <td className="px-4 py-2 text-xs">{(r.snapshot as OrderSnapshot).serviceSummary}</td>
                  <td className="px-4 py-2"><span className={`rounded px-1.5 py-0.5 text-xs ${ORDER_STATUS_STYLE[status]}`}>{ORDER_STATUS_LABELS[status]}</span></td>
                  <td className="px-4 py-2 text-xs tabular-nums">{(r.submitted_at as string).slice(0, 10)}<span className="block text-slate-500">{names.get(r.submitted_by as string) ?? ""}</span></td>
                  <td className="px-4 py-2 text-xs">{emailDeliveryLabel(emailById.get(r.ack_email_id as string))}</td>
                  <td className="px-4 py-2 text-xs">{r.is_test ? <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">Test - not sent</span> : r.forwarded_at ? `Sent to Sarsh Solutions - ${emailDeliveryLabel(emailById.get(r.forward_email_id as string) ?? { status: "sent" })}` : <span className="text-amber-800">Not sent</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
