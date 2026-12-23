import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE } from "@/lib/telecom/catalogue";
import { buildQuote } from "@/lib/telecom/quote-engine";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText } from "@/lib/telecom/quote-document";
import { DEFAULT_PROMOTIONS } from "@/lib/telecom/promotions";
import { TELECOM_CONTRACT_TERM_MONTHS, TELECOM_CREDIT_BANNERS } from "@/lib/telecom/config";
import { emptyStats, showCount } from "@/lib/telecom/stats";

const read = (p: string) => readFileSync(p, "utf8");
const ASOF = "2026-12-17";

describe("Quebec standby badge", () => {
  it("is blue with no strikethrough; excluded keeps its own style", () => {
    const s = read("src/components/telecom/TelecomPageParts.tsx");
    expect(s).toMatch(/p\.status === "standby" \? "bg-blue-100 text-blue-800"/);
    expect(s).toMatch(/"bg-blue-100 text-blue-800" : "bg-rose-50 text-rose-700 line-through"/);
    expect(read("src/app/telecom/pricing/page.tsx")).toMatch(/bg-blue-100[^"]*text-blue-800/);
  });
});

describe("no sample statistics", () => {
  it("removes the sample banner, labels and mock pipeline/call-list data", () => {
    for (const f of ["src/components/telecom/ProviderCampaign.tsx", "src/app/telecom/sales/page.tsx", "src/app/telecom/call-lists/page.tsx", "src/app/telecom/pricing/page.tsx", "src/app/telecom/page.tsx"]) {
      const s = read(f);
      expect(s).not.toMatch(/sample (data|statistics)/i);
      expect(s).not.toMatch(/MOCK_PIPELINE_COUNTS|MOCK_CALL_LISTS/);
    }
    const m = read("src/lib/telecom/mock-data.ts");
    expect(m).not.toMatch(/MOCK_PIPELINE_COUNTS|MOCK_CALL_LISTS/);
  });
  it("shows a dash when live data is not connected and 0 for genuinely none", () => {
    expect(showCount(null)).toBe("—");
    expect(showCount(undefined)).toBe("—");
    expect(showCount(0)).toBe("0");
    expect(emptyStats().leads).toBeNull();
  });
});

describe("36-month commitment on every package", () => {
  it("every active internet package is a confirmed 36-month term; Rogers Mobility has none", () => {
    for (const i of MOCK_CATALOGUE.items.filter((x) => x.active && x.kind !== "mobility" && x.provider !== "telus" && x.provider !== "telusmobility" && x.line !== "xfinity" && !x.id.startsWith("rogers-w-"))) {
      expect([i.id, i.termMonths, i.termConfirmed]).toEqual([i.id, TELECOM_CONTRACT_TERM_MONTHS, true]);
    }
    for (const i of MOCK_CATALOGUE.items.filter((x) => x.kind === "mobility")) expect([i.id, i.termMonths]).toEqual([i.id, null]);
    expect(TELECOM_CONTRACT_TERM_MONTHS).toBe(36);
  });
  it("no outdated contract-term-unconfirmed wording remains in documents", () => {
    const doc = buildQuoteDocument({
      ref: "WQ-T", issuedOn: ASOF, validityDays: null,
      customer: { businessName: "Test Co", contactName: "Pat", email: "p@example.com" } as never,
      catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS,
      input: { province: "ON", mode: "compare", asOf: ASOF, selections: { bell: { internetId: "bell-on-1000" }, rogers: { internetId: "rogers-1500-fttb" } } },
    });
    const all = JSON.stringify(doc) + buildQuoteEmailText(doc, "Agent").body + buildQuoteEmailHtml(doc, "Agent", { siteUrl: "https://x.test" });
    expect(all).not.toMatch(/term to be confirmed|contract term is not confirmed|To be confirmed/i);
    for (const p of doc.providers) expect(p.term).toBe("36-month term");
  });
});

describe("promotional credit placement", () => {
  const q = (province: "ON", sel: object, mode: "bell" | "rogers") =>
    buildQuote({ province, mode, selections: { [mode]: sel }, asOf: ASOF } as never, MOCK_CATALOGUE).quotes[0];
  it("Bell credit is a credit line, not deducted from the monthly price", () => {
    const withInternet = q("ON", { internetId: "bell-on-1000" }, "bell");
    expect(withInternet.appliedCreditsCents).toBe(35000);
    expect(withInternet.subtotalCents).toBe(MOCK_CATALOGUE.items.find((i) => i.id === "bell-on-1000")!.monthlyCents);
  });
  it("mobility carries no credit; the landline has the one-time CA$150 credit on the second invoice", () => {
    for (const i of MOCK_CATALOGUE.items.filter((x) => x.kind === "mobility")) expect([i.id, i.signupCreditCents]).toEqual([i.id, null]);
    const l = MOCK_CATALOGUE.items.find((x) => x.id === "bell-landline")!;
    expect([l.signupCreditCents, l.creditMonth, l.creditConfirmed]).toEqual([15000, 2, true]);
  });
  it("banner copy and amounts", () => {
    expect(TELECOM_CREDIT_BANNERS.bell.amountCents).toBe(35000);
    expect(TELECOM_CREDIT_BANNERS.rogers.amountCents).toBe(DEFAULT_PROMOTIONS.find((p) => p.provider === "rogers")!.amountCents);
    expect(TELECOM_CREDIT_BANNERS.bell.amountCents).toBe(MOCK_CATALOGUE.items.find((i) => i.id === "bell-on-1000")!.signupCreditCents);
    const b = read("src/components/telecom/PromotionBanner.tsx");
    expect(b).toMatch(/emerald/);
    expect(b).not.toMatch(/meta\.accent/);
    expect(read("src/app/telecom/bell/page.tsx")).toMatch(/PromotionBanner provider="bell"/);
    expect(read("src/app/telecom/rogers/page.tsx")).toMatch(/PromotionBanner provider="rogers"/);
    expect(read("src/lib/telecom/config.ts")).toMatch(/Business Internet · 36-month commitment/);
    expect(read("src/lib/telecom/config.ts")).toMatch(/Eligible Rogers Business Internet · 3- or 5-year commitment/);
    expect(read("src/lib/telecom/config.ts")).toMatch(/Applied to your second invoice\./);
  });
});

import { displaySorted, itemsFor } from "@/lib/telecom/catalogue";
import { expandOptions } from "@/lib/telecom/quote-engine";

describe("package ordering (single display order)", () => {
  const sorted = (a: number[]) => a.every((v, i) => i === 0 || a[i - 1] <= v);

  it("internet packages are listed lowest to highest speed, then mobility/landline, for Bell and Rogers", () => {
    for (const prov of ["bell", "rogers"] as const) {
      for (const province of ["ON", "AB", "BC"] as const) {
        const internet = itemsFor(MOCK_CATALOGUE, prov, "internet", province, ASOF);
        expect(sorted(internet.map((i) => i.speedMbps ?? 0))).toBe(true);
      }
    }
    const kinds = displaySorted(MOCK_CATALOGUE.items).map((i) => i.kind);
    expect(kinds.lastIndexOf("internet")).toBeLessThan(kinds.indexOf("mobility"));
    expect(kinds.lastIndexOf("mobility")).toBeLessThan(kinds.indexOf("landline"));
  });

  it("options follow the list order regardless of click order, for both providers", () => {
    for (const [prov, province] of [["bell", "ON"], ["rogers", "ON"]] as const) {
      const list = itemsFor(MOCK_CATALOGUE, prov, "internet", province, ASOF).map((i) => i.id);
      const reversed = [...list].reverse();
      const shuffled = [...list.slice(1), list[0]];
      for (const clicks of [reversed, shuffled, list]) {
        const out = expandOptions({ internetIds: clicks, layout: "separate" }, MOCK_CATALOGUE).map((o) => o.internetId);
        expect(out).toEqual(list);
      }
    }
  });

  it("a partial selection keeps relative order and is numbered 1..n in the document, email, and builder quotes", () => {
    const list = itemsFor(MOCK_CATALOGUE, "bell", "internet", "ON", ASOF).map((i) => i.id);
    const pick = [list[list.length - 1], list[0], list[2]];
    const expected = list.filter((id) => pick.includes(id));
    const input = { province: "ON" as const, mode: "bell" as const, asOf: ASOF, selections: { bell: { internetIds: pick, layout: "separate" as const } } };
    const q = buildQuote(input, MOCK_CATALOGUE).quotes;
    expect(q.map((x) => x.internetId)).toEqual(expected);
    const doc = buildQuoteDocument({ ref: "WQ-ORD", issuedOn: ASOF, validityDays: null, customer: { businessName: "T", contactName: "P", email: "p@example.com" } as never, catalogue: MOCK_CATALOGUE, input });
    expect(doc.providers.map((p) => p.optionIndex)).toEqual([1, 2, 3]);
    expect(doc.providers.map((p) => p.optionCount)).toEqual([3, 3, 3]);
    expect(doc.providers.map((p) => p.optionLabel)).toEqual(q.map((x) => x.optionLabel));
    const text = buildQuoteEmailText(doc, "Agent").body;
    const html = buildQuoteEmailHtml(doc, "Agent", { siteUrl: "https://x.test" });
    const posText = doc.providers.map((p) => text.indexOf(`Option ${p.optionIndex} of 3`));
    const posHtml = doc.providers.map((p) => html.indexOf(`Option ${p.optionIndex} of 3`));
    for (const pos of [posText, posHtml]) expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(pos0(posText)).toBe(true);
  });

  it("a saved/revised selection is re-ordered the same way", () => {
    const ids = itemsFor(MOCK_CATALOGUE, "bell", "internet", "ON", ASOF).map((i) => i.id);
    const saved = { internetIds: [...ids].reverse(), layout: "combined" as const };
    expect(expandOptions(saved, MOCK_CATALOGUE).map((o) => o.internetId)).toEqual(ids);
  });

  it("mobility plans are ordered by the catalogue, not click order", () => {
    const plans = itemsFor(MOCK_CATALOGUE, "rogers", "mobility", "ON", ASOF).map((i) => i.id);
    const out = expandOptions({ mobileLines: [...plans].reverse().map((planId) => ({ planId, qty: 1 })), layout: "separate" }, MOCK_CATALOGUE).map((o) => o.mobileLines![0].planId);
    expect(out).toEqual(plans);
  });

  it("builder lays both providers out on five shared rows", () => {
    const b = read("src/components/telecom/QuoteBuilder.tsx");
    expect(b).toMatch(/lg:grid-rows-\[repeat\(5,auto\)\]/);
    expect(b).toMatch(/lg:row-span-5 lg:grid lg:grid-rows-subgrid/);
    expect(b).toMatch(/<PromotionBanner provider=\{p\}/);
    expect(read("src/app/telecom/pricing/page.tsx")).toMatch(/displaySorted\(MOCK_CATALOGUE\.items\)/);
  });
});

function pos0(p: number[]): boolean {
  return p.every((x) => x >= 0);
}

describe("British Columbia tax (GST 5% + PST 7%)", () => {
  it("is confirmed at 12% total and applies to Bell and Rogers quotes; Quebec stays on standby", () => {
    const bc = MOCK_CATALOGUE.taxRates.find((t) => t.province === "BC")!;
    expect(bc.confirmed).toBe(true);
    expect(bc.components).toEqual([{ name: "GST", rateBps: 500 }, { name: "PST", rateBps: 700 }]);
    expect(MOCK_CATALOGUE.taxRates.find((t) => t.province === "QC")!.confirmed).toBe(false);
    expect(MOCK_CATALOGUE.settings.standbyProvinces).toEqual(["QC"]);
    const r = buildQuote({ province: "BC", mode: "rogers", asOf: ASOF, selections: { rogers: { mobileLines: [{ planId: "rogers-mobile-40", qty: 1 }] } } }, MOCK_CATALOGUE);
    expect(r.issuable).toBe(true);
    const q = r.quotes[0];
    expect(q.taxes.map((t) => t.name)).toEqual(["GST", "PST"]);
    expect(q.taxCents).toBe(Math.round(q.subtotalCents * 0.12));
    expect(buildQuote({ province: "QC", mode: "bell", asOf: ASOF, selections: {} }, MOCK_CATALOGUE).issuable).toBe(false);
  });
});

import { quoteEmailSubject } from "@/lib/telecom/quote-document";
import { renderQuotePdf } from "@/lib/telecom/quote-pdf";

describe("Rogers Mobility has no term; subject lines", () => {
  const customer = { businessName: "T", contactName: "P", email: "p@example.com" } as never;
  const mk = (mode: "bell" | "rogers" | "compare", selections: object, province: "ON" | "AB" = "ON") =>
    buildQuoteDocument({ ref: "WQ-2026-000042", issuedOn: ASOF, validityDays: null, customer, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS, input: { province, mode, asOf: ASOF, selections } as never });
  const mobile = { mobileLines: [{ planId: "rogers-mobile-40", qty: 2 }], layout: "separate" as const };

  it("a Mobility-only quotation shows no term anywhere", async () => {
    const d = mk("rogers", { rogers: mobile });
    expect(d.providers[0].term).toBe("");
    const text = buildQuoteEmailText(d, "Agent").body;
    const html = buildQuoteEmailHtml(d, "Agent", { siteUrl: "https://x.test" });
    expect(text).not.toMatch(/month term|36/);
    expect(html).not.toMatch(/month term/);
    const pdf = await renderQuotePdf(d);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
  it("combined Internet + Mobility states the 36 months apply to the internet service only", () => {
    const d = mk("rogers", { rogers: { internetIds: ["rogers-1500-fttb"], ...mobile, layout: "combined" } });
    expect(d.providers[0].term).toBe("36-month term (internet service only)");
    expect(buildQuoteEmailText(d, "Agent").body).toMatch(/\(36-month term \(internet service only\)\)/);
    expect(d.providers[0].internetRows.find((r) => r.label === "Contract length")!.value).toBe("36 months");
  });
  it("internet-only keeps the plain 36-month term; prices are unchanged by the term change", () => {
    const d = mk("rogers", { rogers: { internetIds: ["rogers-1500-fttb"], layout: "separate" } });
    expect(d.providers[0].term).toBe("36-month term");
    const m = mk("rogers", { rogers: mobile });
    const plan = MOCK_CATALOGUE.items.find((x) => x.id === "rogers-mobile-40")!;
    expect(m.providers[0].subtotal).toBe(`$${((plan.monthlyCents * 2) / 100).toFixed(2)}`);
  });
  it("subject lines are Title Case, name the provider(s) and keep the unique reference", () => {
    expect(buildQuoteEmailText(mk("bell", { bell: { internetIds: ["bell-on-1000"] } }), "A").subject).toBe("Your Bell Business Quotation WQ-2026-000042");
    expect(buildQuoteEmailText(mk("rogers", { rogers: mobile }), "A").subject).toBe("Your Rogers Business Quotation WQ-2026-000042");
    const both = mk("compare", { bell: { internetIds: ["bell-on-1000"] }, rogers: { internetIds: ["rogers-1500-fttb"] } });
    expect(quoteEmailSubject(both)).toBe("Your Bell & Rogers Business Quotation WQ-2026-000042");
    expect(buildQuoteEmailText(both, "A").subject).not.toMatch(/internet quotation/i);
  });
});
