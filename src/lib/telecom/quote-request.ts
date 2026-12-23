// Validation of the PDF/quote request body (pure). Whitelists provinces and
// modes and bounds every string and quantity.
import type { ProvinceCode } from "./catalogue";
import type { QuoteCustomer } from "./quote-document";
import { QUOTE_PROVINCE_CODES, type ProviderSelection, type QuoteInput, type TelusMobilitySelection } from "./quote-engine";

const PROVINCES: ProvinceCode[] = QUOTE_PROVINCE_CODES;
const MODES = ["bell", "rogers", "telus", "telusmobility", "compare"] as const;

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const qty = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 50 ? (v as number) : 0);

function telusMobility(v: unknown): TelusMobilitySelection | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (o.plan !== "byod" && o.plan !== "device") return undefined;
  const devices = Array.isArray(o.devices) ? o.devices : [];
  return {
    plan: o.plan,
    lines: qty(o.lines),
    devices: devices
      .map((d) => ({ deviceId: str((d as Record<string, unknown>)?.deviceId, 64), qty: qty((d as Record<string, unknown>)?.qty) }))
      .filter((d) => d.deviceId && d.qty > 0)
      .slice(0, 10),
  };
}

function selection(v: unknown): ProviderSelection {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const lines = Array.isArray(o.mobileLines) ? o.mobileLines : [];
  return {
    internetId: typeof o.internetId === "string" ? str(o.internetId, 64) : null,
    internetIds: Array.isArray(o.internetIds) ? [...new Set(o.internetIds.map((v) => str(v, 64)).filter(Boolean))].slice(0, 20) : [],
    layout: o.layout === "separate" ? "separate" : "combined",
    mobileLines: lines
      .map((l) => ({ planId: str((l as Record<string, unknown>)?.planId, 64), qty: qty((l as Record<string, unknown>)?.qty) }))
      .filter((l) => l.planId && l.qty > 0)
      .slice(0, 10),
    landlineQty: qty(o.landlineQty),
    ...(telusMobility(o.telusMobility) ? { telusMobility: telusMobility(o.telusMobility) } : {}),
  };
}

export function parseQuoteBody(json: unknown): { ok: true; value: { customer: QuoteCustomer; input: Omit<QuoteInput, "asOf">; leadId: string | null; reviseOf: string | null; telusBusinessConfirmed: boolean } } | { ok: false; error: string } {
  if (!json || typeof json !== "object") return { ok: false, error: "Invalid request." };
  const o = json as Record<string, unknown>;
  if (!PROVINCES.includes(o.province as ProvinceCode)) return { ok: false, error: "Unsupported province." };
  if (!MODES.includes(o.mode as (typeof MODES)[number])) return { ok: false, error: "Unsupported quote type." };
  const c = (o.customer && typeof o.customer === "object" ? o.customer : {}) as Record<string, unknown>;
  const sel = (o.selections && typeof o.selections === "object" ? o.selections : {}) as Record<string, unknown>;
  const bill = typeof o.currentMonthlyBillCents === "number" && Number.isInteger(o.currentMonthlyBillCents) && o.currentMonthlyBillCents >= 0 && o.currentMonthlyBillCents < 10_000_000 ? o.currentMonthlyBillCents : null;
  const leadId = typeof o.leadId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(o.leadId) ? o.leadId.toLowerCase() : null;
  const reviseOf = typeof o.reviseOf === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(o.reviseOf) ? o.reviseOf.toLowerCase() : null;
  return {
    ok: true,
    value: {
      leadId,
      reviseOf,
      telusBusinessConfirmed: o.telusBusinessConfirmed === true,
      customer: {
        businessName: str(c.businessName, 120),
        contactName: str(c.contactName, 120),
        email: str(c.email, 160),
        phone: str(c.phone, 40),
        serviceAddress: str(c.serviceAddress, 200),
        city: str(c.city, 80),
      },
      input: {
        province: o.province as ProvinceCode,
        mode: o.mode as QuoteInput["mode"],
        selections: { bell: selection(sel.bell), rogers: selection(sel.rogers), telus: selection(sel.telus), telusmobility: selection(sel.telusmobility) },
        currentMonthlyBillCents: bill,
        // Rogers Xfinity Residential: the service address type and the agent's cross-sell choice.
        ...(o.addressType === "residential" ? { addressType: "residential" as const, xfinityCrossSell: o.xfinityCrossSell === true, xfinityCrossSellConfirmed: o.xfinityCrossSellConfirmed === true } : {}),
      },
    },
  };
}
