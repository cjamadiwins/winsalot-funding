import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { MOCK_CATALOGUE, TELUS_MOBILITY_IDS, type ProvinceCode } from "../telecom/catalogue";
import { buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, type QuoteDocument } from "../telecom/quote-document";
import { QUOTE_FOOTER_LINES, quoteFooterHtml, quoteFooterText } from "../telecom/quote-footer";
import { renderQuotePdf } from "../telecom/quote-pdf";
import type { QuoteInput } from "../telecom/quote-engine";

const FOOTER = ["Winsalot Corp.", "On behalf of Sarsh Solutions", "Bell, Rogers and TELUS Sales Partner", "647-300-1270"];
const AS_OF = "2026-12-23";
const customer = { businessName: "Test Co", contactName: "Pat", email: "p@test.invalid", phone: "", serviceAddress: "1 Test St", city: "X" };
const mk = (province: ProvinceCode, input: Omit<QuoteInput, "province" | "asOf">, extra: { telusBusinessConfirmed?: boolean } = {}): QuoteDocument =>
  buildQuoteDocument({ ref: "WQ-T", issuedOn: AS_OF, validityDays: 30, customer, catalogue: MOCK_CATALOGUE, ...extra, input: { province, asOf: AS_OF, ...input } });

const hasPdftotext = (() => { try { execFileSync("pdftotext", ["-v"], { stdio: "ignore" }); return true; } catch { return false; } })();
const pdfText = (pdf: Buffer) => execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf }).toString().replace(/\s+/g, " ");

// Every provider and product, in a province where it is offered.
const CASES: [string, QuoteDocument][] = [
  ["Bell Internet", mk("ON", { mode: "bell", selections: { bell: { internetId: "bell-on-1000" } } })],
  ["Bell Business Phone (landline)", mk("ON", { mode: "bell", selections: { bell: { landlineQty: 2 } } })],
  ["Bell + Rogers side by side", mk("ON", { mode: "compare", selections: { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } } })],
  ["Rogers Internet", mk("ON", { mode: "rogers", selections: { rogers: { internetId: "rogers-1500-fttb" } } })],
  ["Rogers Mobility", mk("SK", { mode: "rogers", selections: { rogers: { mobileLines: [{ planId: "rogers-mobile-65", qty: 2 }] } } })],
  ["Rogers Residential (Xfinity)", mk("AB", { mode: "rogers", addressType: "residential", selections: { rogers: { internetId: "rogers-x-500-net" } } })],
  ["TELUS Internet", mk("AB", { mode: "telus", selections: { telus: { internetId: "telus-internet-50" } } }, { telusBusinessConfirmed: true })],
  ["TELUS Mobility", mk("NU", { mode: "telusmobility", selections: { telusmobility: { telusMobility: { plan: "device", lines: 1, devices: [{ deviceId: TELUS_MOBILITY_IDS.pixel11, qty: 1 }] } } } })],
];

describe("shared quote footer", () => {
  it("is the one approved wording", () => {
    expect([...QUOTE_FOOTER_LINES]).toEqual(FOOTER);
    expect(quoteFooterText()).toEqual(["Winsalot Corp.", "", ...FOOTER.slice(1)]);
    expect(quoteFooterHtml((v) => v)).toBe('Winsalot Corp.<br><br>On behalf of Sarsh Solutions<br>Bell, Rogers and TELUS Sales Partner<br><a href="tel:+16473001270" style="color:inherit;text-decoration:underline">647-300-1270</a>');
  });
  for (const [name, doc] of CASES) {
    it(`${name}: identical footer in the document, plain-text email, HTML email and PDF`, async () => {
      expect(doc.providers.length).toBeGreaterThan(0);
      expect(doc.brandLines).toEqual(quoteFooterText());
      const text = buildQuoteEmailText(doc, "Agent").body;
      expect(text).toContain(quoteFooterText().join("\n"));
      const html = buildQuoteEmailHtml(doc, "Agent", { siteUrl: "https://x.test" });
      expect(html).toContain(quoteFooterHtml((v) => v.replace(/&/g, "&amp;")));
      expect(html).not.toContain("Business Telecommunications Solutions");
      const pdf = await renderQuotePdf(doc);
      expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
      if (hasPdftotext) {
        const t = pdfText(pdf);
        for (const l of FOOTER) expect(t).toContain(l);
        expect(t).not.toContain("Prepared on behalf");
      }
    }, 30000);
  }
  it("provider logos and brand colours still differ per provider", () => {
    const html = (d: QuoteDocument) => buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    expect(html(CASES[0][1])).toContain("/telecom-logos/bell-logo.jpg");
    expect(html(CASES[3][1])).toContain("/telecom-logos/rogers-logo.jpg");
    expect(html(CASES[7][1])).toContain("/telecom-logos/telus-logo.jpg");
    expect(html(CASES[7][1])).toContain("#4B286D");
  });

  // The footer is pinned to the bottom of every page, at the same position for every provider.
  it.skipIf(!hasPdftotext)("PDF footer sits at the same place at the bottom of every page for every provider", async () => {
    const ys = new Set<string>();
    for (const [, doc] of CASES) {
      const xml = execFileSync("pdftotext", ["-bbox", "-", "-"], { input: await renderQuotePdf(doc) }).toString();
      const pages = xml.split("<page ").slice(1);
      expect(pages.length).toBeGreaterThan(0);
      for (const page of pages) {
        const height = Number(/height="([\d.]+)"/.exec(page)![1]);
        const phone = [...page.matchAll(/yMin="([\d.]+)"[^>]*>647-300-1270</g)].map((m) => Number(m[1]));
        expect(phone).toHaveLength(1);
        expect(phone[0]).toBeGreaterThan(height * 0.9); // bottom tenth of the page
        ys.add(phone[0].toFixed(1));
      }
    }
    expect(ys.size).toBe(1);
  });
});
