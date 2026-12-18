"use client";

import { useState } from "react";
import ProviderLogo from "./ProviderLogo";
import { submitOrderAction } from "@/app/telecom/order-actions";
import { validateOrderForm, cleanOrderForm, ORDER_ACK_DISCLAIMER, providerLabel, serviceLabel, snapshotFromQuote, type OrderFormInput } from "@/lib/telecom/order";
import type { ProviderKey } from "@/lib/telecom/catalogue";
import type { QuoteDocument } from "@/lib/telecom/quote-document";

export type OrderFormPrefill = { quoteId: string; leadId: string | null; document: QuoteDocument; provider: ProviderKey; isAdmin?: boolean };

const PROVINCE_NAMES: Record<string, string> = { ON: "Ontario", AB: "Alberta", BC: "British Columbia", SK: "Saskatchewan", MB: "Manitoba", QC: "Quebec" };

// Two-step order entry: fill in (pre-populated from the accepted quotation) ->
// review everything -> submit. The prices, taxes and credits shown come from
// the frozen quotation; the server recomputes them again and never reads a
// number from this form.
export default function OrderForm({ quoteId, document: doc, provider: initialProvider, isAdmin = false }: OrderFormPrefill) {
  const providers = [...new Set(doc.providers.map((p) => p.provider))];
  const c = doc.customer;
  const [form, setForm] = useState<OrderFormInput>({
    ownerName: c.contactName, legalBusinessName: c.businessName, customerEmail: c.email, contactNumber: c.phone,
    serviceAddress: c.serviceAddress, businessAddressSame: true, businessAddress: "", unitOrFloor: "",
    siteContactName: c.contactName, siteContactNumber: c.phone, province: doc.province, postalCode: "",
    provider: providers.includes(initialProvider) ? initialProvider : providers[0], optionIndex: 1, notes: "", consentGiven: false,
  });
  const [step, setStep] = useState<"edit" | "review">("edit");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [done, setDone] = useState<Extract<Awaited<ReturnType<typeof submitOrderAction>>, { ok: true }> | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const set = <K extends keyof OrderFormInput>(k: K, v: OrderFormInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const options = doc.providers.filter((p) => p.provider === form.provider);
  const snapshot = snapshotFromQuote(doc, form.provider, form.optionIndex);
  // Rogers Xfinity Residential Internet: read from the frozen quotation (the server re-reads it too).
  const residential = snapshot?.residential === true;

  function review() {
    const clean = cleanOrderForm(form);
    const errs = validateOrderForm(clean, residential);
    if (clean.province !== doc.province) errs.push(`The province must match the quotation (${doc.province}).`);
    if (!snapshot) errs.push("Choose a valid option from the quotation.");
    setErrors(errs);
    if (!errs.length) { setForm(clean); setStep("review"); }
  }

  async function submit() {
    setBusy(true);
    setFailure(null);
    try {
      const res = await submitOrderAction(quoteId, form, isAdmin && testMode);
      if (res.ok) setDone(res);
      else setFailure(res.error);
    } catch {
      setFailure("The order could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const line = (ok: boolean, good: string, bad: string | null, skipped = false) => (
      <li className={skipped ? "text-slate-700" : ok ? "text-emerald-900" : "text-amber-900"}>{skipped ? "–" : ok ? "✓" : "!"} {ok ? good : bad}</li>
    );
    return (
      <section className="rounded-xl border-2 border-emerald-600 bg-emerald-50 p-5" role="status">
        <h2 className="text-lg font-bold text-emerald-800">{done.isTest ? "Test order" : "Order"} {done.ref} submitted</h2>
        <p className="mt-1 text-sm text-emerald-900">The order is saved under the customer&apos;s profile. Three separate notifications were attempted:</p>
        <ul className="mt-2 space-y-1 text-sm">
          {line(done.emailed, "Order acknowledgement email sent to the customer.", `Customer email not sent: ${done.emailNote ?? "unknown"}`)}
          {line(done.partnerSent, "Complete order email sent to Sarsh Solutions.", done.partnerNote ? `Sarsh Solutions email: ${done.partnerNote}` : "Sarsh Solutions email not sent.", done.isTest)}
          {line(done.adminNotified, "Administrator notified by email.", `Administrator email not sent: ${done.adminNote ?? "unknown"}`)}
        </ul>
        <p className="mt-2 text-xs text-slate-700">Any email that did not go out can be re-sent from the order page. The order itself is saved either way.</p>
        <a href={`/telecom/orders/${done.id}`} className="mt-3 inline-block rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white">View order</a>
      </section>
    );
  }

  const field = (label: string, key: keyof OrderFormInput, opts: { type?: string; required?: boolean; disabled?: boolean } = {}) => (
    <label className="text-sm">
      <span className="mb-1 block text-xs font-semibold text-slate-600">{label}{opts.required === false ? "" : " *"}</span>
      <input type={opts.type ?? "text"} value={String(form[key] ?? "")} disabled={opts.disabled} onChange={(e) => set(key, e.target.value as never)} className="w-full rounded-md border px-2 py-1.5 disabled:bg-slate-100" />
    </label>
  );

  if (step === "review") {
    return (
      <section className="space-y-4 rounded-xl border bg-white p-4" aria-label="Review order">
        <div className="flex items-center gap-3"><ProviderLogo provider={form.provider} showName xfinity={residential} /><h2 className="text-base font-semibold">Review your order</h2></div>
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Check every detail. Submitting enters the order and sends three emails: an <b>order acknowledgement</b> to the customer, the complete order to Sarsh Solutions (who will send the customer their service agreement) and a notice to the Winsalot administrator. {ORDER_ACK_DISCLAIMER}</p>
        {isAdmin && testMode && <p className="rounded-lg border-2 border-amber-500 bg-amber-100 p-3 text-sm font-semibold text-amber-900">TEST ORDER: nothing will be sent to Sarsh Solutions.</p>}
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {[
            ["Owner's full name", form.ownerName], ...(residential ? [] : [["Legal business name", form.legalBusinessName]]), ["Customer email", form.customerEmail], ["Contact number", form.contactNumber],
            ["Service address", `${form.serviceAddress}${form.unitOrFloor ? `, Unit/Floor ${form.unitOrFloor}` : ""}`],
            ...(residential ? [] : [["Business address", form.businessAddressSame ? "Same as service address" : form.businessAddress]]),
            ["Site contact", `${form.siteContactName} (${form.siteContactNumber})`], ["Province / postal code", `${PROVINCE_NAMES[form.province] ?? form.province} ${form.postalCode}`],
            ["Service provider", serviceLabel(form.provider, residential)], ["Additional notes", form.notes || "None"],
          ].map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>)}
        </dl>
        {snapshot && (
          <div className="rounded-lg border p-3 text-sm">
            <div className="mb-1 font-semibold">Selected service and plan (from quotation {snapshot.quoteRef})</div>
            <div>{snapshot.serviceSummary}</div>
            <div className="mt-2 flex justify-between"><span>Monthly price (before tax)</span><span className="tabular-nums">{snapshot.subtotal}</span></div>
            {snapshot.taxes.map((t) => <div key={t.name} className="flex justify-between text-slate-600"><span>{t.name}</span><span className="tabular-nums">{t.amount}</span></div>)}
            <div className="flex justify-between border-t pt-1 font-bold"><span>Monthly total (after tax)</span><span className="tabular-nums">{snapshot.monthlyTotal}</span></div>
            {snapshot.term && <div className="mt-1 text-xs text-slate-600">{snapshot.term}</div>}
            {snapshot.credits.map((cr) => <div key={cr} className="mt-2 rounded border-2 border-emerald-600 bg-emerald-50 p-2 text-sm font-bold text-emerald-700">{cr}</div>)}
          </div>
        )}
        {failure && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{failure}</p>}
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={submit} disabled={busy} className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Submitting..." : "Confirm and submit order"}</button>
          <button type="button" onClick={() => setStep("edit")} disabled={busy} className="rounded-md border px-4 py-2 text-sm">Back to edit</button>
        </div>
      </section>
    );
  }

  return (
    <form className="space-y-5 rounded-xl border bg-white p-4" onSubmit={(e) => { e.preventDefault(); review(); }} aria-label="Submit order">
      <p className="text-xs text-slate-600">Details are filled in from quotation <b>{doc.ref}</b>. Fields marked * are required.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("Owner's full name", "ownerName")}
        {field(residential ? "Business name (optional)" : "Legal business name", "legalBusinessName", { required: !residential })}
        {field("Customer email address", "customerEmail", { type: "email" })}
        {field("Contact number", "contactNumber", { type: "tel" })}
        {field("Service address", "serviceAddress")}
        {field("Unit or floor number (if applicable)", "unitOrFloor", { required: false })}
        {!residential && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.businessAddressSame} onChange={(e) => set("businessAddressSame", e.target.checked)} />Business address is the same as service address</label>}
        {!residential && !form.businessAddressSame && <div className="sm:col-span-2">{field("Business address", "businessAddress")}</div>}
        {field("Site contact name", "siteContactName")}
        {field("Site contact number", "siteContactNumber", { type: "tel" })}
        <label className="text-sm">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Province *</span>
          <select value={form.province} onChange={(e) => set("province", e.target.value)} className="w-full rounded-md border px-2 py-1.5">
            {Object.entries(PROVINCE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {field("Postal code", "postalCode")}
        <label className="text-sm">
          <span className="mb-1 block text-xs font-semibold text-slate-600">Service provider *</span>
          <select value={form.provider} onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value as ProviderKey, optionIndex: 1 }))} className="w-full rounded-md border px-2 py-1.5">
            {providers.map((p) => <option key={p} value={p}>{providerLabel(p)}</option>)}
          </select>
        </label>
      </div>
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-slate-600">Selected service and plan * (from the quotation)</legend>
        <div className="space-y-2">
          {options.map((o, i) => (
            <label key={i} className="flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-sm has-[:checked]:border-slate-900 has-[:checked]:bg-slate-50">
              <input type="radio" name="option" checked={form.optionIndex === i + 1} onChange={() => set("optionIndex", i + 1)} className="mt-1" />
              <span className="flex-1">
                <span className="font-medium">{o.optionLabel || o.providerName}</span>
                <span className="block text-xs text-slate-600">{o.subtotal} before tax · {o.taxes.map((t) => `${t.name} ${t.amount}`).join(" + ")} · <b>{o.monthlyTotal}</b> after tax{o.term ? ` · ${o.term}` : ""}</span>
                {[...(o.promotions ?? []).map((p) => p.detail), ...(o.billCredits ?? []).map((b) => b.text)].map((t) => <span key={t} className="mt-0.5 block text-xs font-bold text-emerald-700">{t}</span>)}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm">
        <span className="mb-1 block text-xs font-semibold text-slate-600">Additional order notes</span>
        <textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} rows={3} maxLength={1000} className="w-full rounded-md border px-2 py-1.5" />
      </label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={form.consentGiven} onChange={(e) => set("consentGiven", e.target.checked)} className="mt-1" />The customer agreed to place this order and to have their details shared with Sarsh Solutions, our telecommunications sales partner. *</label>
      {isAdmin && (
        <label className="flex items-start gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 p-3 text-sm"><input type="checkbox" checked={testMode} onChange={(e) => setTestMode(e.target.checked)} className="mt-1" /><span><b>Test order (admin only)</b> - nothing is emailed to Sarsh Solutions and the order does not block a real order for this customer. The customer and administrator emails are still sent, marked [TEST].</span></label>
      )}
      {errors.length > 0 && <ul className="list-disc rounded-lg border border-red-200 bg-red-50 p-3 pl-7 text-sm text-red-800" role="alert">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <button className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Review order</button>
    </form>
  );
}
