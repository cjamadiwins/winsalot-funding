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
  it("every active catalogue item is a confirmed 36-month term", () => {
    for (const i of MOCK_CATALOGUE.items.filter((x) => x.active)) {
      expect([i.id, i.termMonths, i.termConfirmed]).toEqual([i.id, TELECOM_CONTRACT_TERM_MONTHS, true]);
    }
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
  it("landline and mobility carry no promotional credit", () => {
    for (const i of MOCK_CATALOGUE.items.filter((x) => x.kind !== "internet")) expect([i.id, i.signupCreditCents]).toEqual([i.id, null]);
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
    expect(read("src/lib/telecom/config.ts")).toMatch(/Eligible Business Internet · 36-month commitment/);
    expect(read("src/lib/telecom/config.ts")).toMatch(/Applied to your second invoice\./);
  });
});
