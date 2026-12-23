import { describe, expect, it } from "vitest";
import { itemsFor, MOCK_CATALOGUE, type Catalogue } from "../telecom/catalogue";
import { DEFAULT_PROMOTIONS } from "../telecom/promotions";
import { ALTERNATIVES_NOTE, buildQuoteDocument, buildQuoteEmailHtml, buildQuoteEmailText, canEmailQuote } from "../telecom/quote-document";
import { buildQuote, expandOptions, MAX_QUOTE_OPTIONS, type ProviderSelection, type QuoteMode } from "../telecom/quote-engine";
import { renderQuotePdf } from "../telecom/quote-pdf";
import { parseQuoteBody } from "../telecom/quote-request";
import { QUOTE_FOOTER_LINES } from "../telecom/quote-footer";
import { resendQuote, type Actor, type QuoteRow, type TelecomRepo } from "../telecom/workflow";

const ASOF = "2026-12-17";
const cust = { businessName: "Test Bakery Ltd.", contactName: "Pat Tester", email: "pat@test-bakery.invalid", phone: "", serviceAddress: "1 Test St", city: "Toronto" };
const q = (province: "ON" | "AB" | "BC", mode: QuoteMode, selections: { bell?: ProviderSelection; rogers?: ProviderSelection }, cat: Catalogue = MOCK_CATALOGUE) =>
  buildQuote({ province, mode, selections, asOf: ASOF }, cat);
const doc = (mode: QuoteMode, selections: { bell?: ProviderSelection; rogers?: ProviderSelection }, province: "ON" | "AB" | "BC" = "ON") =>
  buildQuoteDocument({ ref: "WQ-2026-000001", issuedOn: ASOF, validityDays: 30, customer: cust, input: { province, mode, selections, asOf: ASOF }, catalogue: MOCK_CATALOGUE, promotions: DEFAULT_PROMOTIONS });

const bellNet = itemsFor(MOCK_CATALOGUE, "bell", "internet", "ON", ASOF);

describe("alternative packages are options, never one summed total", () => {
  it("separate layout: one option per package, each priced on its own", () => {
    const r = q("ON", "bell", { bell: { internetIds: ["bell-on-50", "bell-on-100", "bell-on-1500"], layout: "separate" } });
    expect(r.quotes).toHaveLength(3);
    expect(r.quotes.map((x) => x.subtotalCents)).toEqual([5995, 6495, 7495]);
    expect(r.quotes.every((x) => x.lines.length === 1)).toBe(true);
  });
  it("combined layout: internet packages stay alternatives, add-ons are added to each", () => {
    const r = q("ON", "bell", { bell: { internetIds: ["bell-on-50", "bell-on-100"], landlineQty: 2, layout: "combined" } });
    expect(r.quotes).toHaveLength(2);
    expect(r.quotes.map((x) => x.subtotalCents)).toEqual([5995 + 2 * 2871, 6495 + 2 * 2871]);
  });
  it("select-all across Bell ON: every internet package plus landline, none summed", () => {
    const ids = bellNet.map((i) => i.id);
    const r = q("ON", "bell", { bell: { internetIds: ids, landlineQty: 1, layout: "separate" } });
    expect(r.quotes).toHaveLength(ids.length + 1);
    const total = r.quotes.reduce((s, x) => s + x.subtotalCents, 0);
    expect(r.quotes.every((x) => x.subtotalCents < total)).toBe(true);
    expect(r.cheaper).toBeNull();
  });
  it("legacy single internetId still gives one combined quote", () => {
    const r = q("ON", "bell", { bell: { internetId: "bell-on-100", landlineQty: 1 } });
    expect(r.quotes).toHaveLength(1);
    expect(r.quotes[0].subtotalCents).toBe(6495 + 2871);
  });
  it("caps the number of options", () => {
    const sel: ProviderSelection = { internetIds: Array.from({ length: 60 }, () => "bell-on-100"), layout: "separate" };
    expect(expandOptions(sel, MOCK_CATALOGUE).length).toBe(1); // duplicates collapse
    const r = q("ON", "bell", { bell: { internetIds: bellNet.map((i) => i.id), mobileLines: [], landlineQty: 1, layout: "separate" } });
    expect(r.quotes.length).toBeLessThanOrEqual(MAX_QUOTE_OPTIONS);
  });
});

describe("Rogers mobility, landlines and quantities", () => {
  it("prices mobility lines by quantity with Ontario HST", () => {
    const r = q("ON", "rogers", { rogers: { mobileLines: [{ planId: "rogers-mobile-40", qty: 3 }, { planId: "rogers-mobile-55", qty: 2 }], layout: "combined" } });
    expect(r.quotes).toHaveLength(1);
    expect(r.quotes[0].subtotalCents).toBe(3 * 4000 + 2 * 5500);
    expect(r.quotes[0].taxCents).toBe(Math.round(23000 * 0.13));
  });
  it("separate layout: each mobility plan is its own option with its own quantity", () => {
    const r = q("ON", "rogers", { rogers: { mobileLines: [{ planId: "rogers-mobile-40", qty: 3 }, { planId: "rogers-mobile-65", qty: 1 }], layout: "separate" } });
    expect(r.quotes.map((x) => x.subtotalCents)).toEqual([12000, 6500]);
  });
  it("mobility is available in Alberta (GST only), and Rogers internet is now quoted there too", () => {
    const ab = q("AB", "rogers", { rogers: { mobileLines: [{ planId: "rogers-mobile-55", qty: 1 }] } });
    expect(ab.quotes[0].errors).toEqual([]);
    expect(ab.quotes[0].taxCents).toBe(275);
    expect(q("AB", "rogers", { rogers: { internetIds: ["rogers-w-1500-3y-solo"] } }).quotes[0].errors).toEqual([]);
    expect(q("AB", "rogers", { rogers: { internetIds: ["rogers-1500-fttb"] } }).quotes[0].errors.join()).toMatch(/not available in AB/); // Ontario-only item
  });
  it("Rogers $10 internet+mobility discount applies only in a combined option", () => {
    const comb = q("ON", "rogers", { rogers: { internetIds: ["rogers-1500-fttb"], mobileLines: [{ planId: "rogers-mobile-40", qty: 1 }], layout: "combined" } });
    expect(comb.quotes[0].discounts.length).toBe(1);
    const sep = q("ON", "rogers", { rogers: { internetIds: ["rogers-1500-fttb"], mobileLines: [{ planId: "rogers-mobile-40", qty: 1 }], layout: "separate" } });
    expect(sep.quotes.every((x) => x.discounts.length === 0)).toBe(true);
  });
  it("one-time charges come only from catalogue install fees, taxed and shown separately", () => {
    const none = q("ON", "bell", { bell: { internetIds: ["bell-on-100"] } });
    expect(none.quotes[0].oneTimeTotalCents).toBe(0);
    const cat: Catalogue = { ...MOCK_CATALOGUE, items: MOCK_CATALOGUE.items.map((i) => (i.id === "bell-landline" ? { ...i, installFeeCents: 5000 } : i)) };
    const r = q("ON", "bell", { bell: { landlineQty: 2 } }, cat);
    expect(r.quotes[0].oneTimeTotalCents).toBe(11300); // 2 x $50 + 13% HST
    expect(r.quotes[0].monthlyTotalCents).toBe(Math.round(2 * 2871 * 1.13));
    const d = buildQuoteDocument({ ref: "R", issuedOn: ASOF, validityDays: null, customer: cust, input: { province: "ON", mode: "bell", selections: { bell: { landlineQty: 2 } }, asOf: ASOF }, catalogue: cat });
    expect(d.providers[0].oneTime?.total).toBe("$113.00");
  });
});

describe("documents, email and PDF", () => {
  const d = doc("compare", {
    bell: { internetIds: ["bell-on-100", "bell-on-1500"], layout: "separate" },
    rogers: { internetIds: ["rogers-1500-fttb", "rogers-1500-nonfttb"], mobileLines: [{ planId: "rogers-mobile-40", qty: 2 }], layout: "separate" },
  });
  it("labels each option and carries the alternatives note", () => {
    expect(d.providers).toHaveLength(5);
    expect(d.alternativesNote).toBe(ALTERNATIVES_NOTE);
    expect(d.providers.filter((p) => p.provider === "bell").map((p) => `${p.optionIndex}/${p.optionCount}`)).toEqual(["1/2", "2/2"]);
    expect(d.comparison).toBeNull(); // many options: no single "cheaper" verdict
  });
  it("$600 bill credit only on Rogers options that include internet; never Bell", () => {
    const rogers = d.providers.filter((p) => p.provider === "rogers");
    expect(rogers.map((p) => (p.billCredits ?? []).filter((c) => c.text.includes("CA$600.00")).length)).toEqual([1, 1, 0]);
    expect(d.providers.filter((p) => p.provider === "bell").every((p) => !(p.billCredits ?? []).some((c) => c.text.includes("600")))).toBe(true);
  });
  it("email text and HTML show options, the note and the new brand wording", () => {
    const t = buildQuoteEmailText(d, "Agent").body;
    const h = buildQuoteEmailHtml(d, "Agent", { siteUrl: "https://example.test" });
    for (const b of [t, h]) {
      expect(b).toContain(ALTERNATIVES_NOTE);
      expect(b).toContain("Option 2 of 2");
      expect(b).toContain("Prepared on behalf of Sarsh Solutions, a Bell, Rogers and TELUS Sales Partner.");
    }
    expect(QUOTE_FOOTER_LINES[0]).toBe("Winsalot Corp.");
    expect(t).not.toMatch(/commission/i);
  });
  it("stores the request for revision and no commission data", () => {
    expect(d.request?.selections.bell?.internetIds).toEqual(["bell-on-100", "bell-on-1500"]);
    expect(JSON.stringify(d)).not.toMatch(/commission/i);
  });
  it("a single-option quote has no alternatives note", () => {
    expect(doc("bell", { bell: { internetId: "bell-on-100" } }).alternativesNote).toBeUndefined();
  });
  it("renders a multi-option PDF", async () => {
    const buf = await renderQuotePdf(d);
    expect(buf.subarray(0, 4).toString()).toBe("%PDF");
  }, 30000);
  it("revisionOf is recorded", () => {
    const r = buildQuoteDocument({ ref: "WQ-2", issuedOn: ASOF, validityDays: null, customer: cust, input: { province: "ON", mode: "bell", selections: { bell: { internetId: "bell-on-100" } }, asOf: ASOF }, catalogue: MOCK_CATALOGUE, revisionOf: "WQ-1" });
    expect(r.revisionOf).toBe("WQ-1");
  });
});

describe("request parsing", () => {
  it("accepts and bounds internetIds, layout and reviseOf", () => {
    const r = parseQuoteBody({ province: "ON", mode: "bell", customer: {}, selections: { bell: { internetIds: Array.from({ length: 50 }, (_, i) => `id-${i}`), layout: "separate" } }, reviseOf: "11111111-1111-1111-1111-111111111111" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.input.selections.bell?.internetIds).toHaveLength(20);
      expect(r.value.input.selections.bell?.layout).toBe("separate");
      expect(r.value.reviseOf).toBe("11111111-1111-1111-1111-111111111111");
    }
    const bad = parseQuoteBody({ province: "ON", mode: "bell", customer: {}, selections: { bell: { layout: "x" } }, reviseOf: "nope" });
    if (bad.ok) { expect(bad.value.input.selections.bell?.layout).toBe("combined"); expect(bad.value.reviseOf).toBeNull(); }
  });
});

describe("resend", () => {
  const owner: Actor = { id: "a1", name: "Agent", level: "agent" };
  function repoWith(status: QuoteRow["status"]) {
    const row: QuoteRow = { id: "q1", ref: "WQ-2026-000001", document: { ...doc("bell", { bell: { internetId: "bell-on-100" } }), isPreview: false, previewReason: null }, status, createdBy: owner.id, sentAt: status === "draft" ? null : "2026-12-10T00:00:00Z", emailId: "e0", followUpsDone: 0, leadId: null };
    const audits: { action: string }[] = [];
    const repo = {
      getQuote: async () => row, audit: async (e: { action: string }) => { audits.push(e); },
      markQuoteResent: async (_id: string, p: { emailId: string }) => { row.emailId = p.emailId; },
      countQuoteResends: async () => audits.filter((a) => a.action === "resent").length,
    } as unknown as TelecomRepo;
    return { row, audits, repo };
  }
  const base = (repo: TelecomRepo, over: Partial<Parameters<typeof resendQuote>[0]> = {}) => ({
    repo, actor: owner, quoteId: "q1", now: "2026-12-17T10:00:00Z", render: async () => Buffer.from("pdf"),
    checkRecipient: async () => null, unsubscribeUrl: async () => "https://x.test/unsubscribe/t", siteUrl: "https://x.test",
    send: async () => ({ emailId: "e1" }), ...over,
  });
  it("re-sends a sent quote with a fresh idempotency key per resend and tracks the new email", async () => {
    const { repo, row, audits } = repoWith("opened");
    const keys: string[] = [];
    const send = async (m: { requestKey: string }) => { keys.push(m.requestKey); return { emailId: `e${keys.length}` }; };
    expect((await resendQuote(base(repo, { send }))).ok).toBe(true);
    expect((await resendQuote(base(repo, { send }))).ok).toBe(true);
    expect(keys).toEqual(["telecom-quote-q1-resend-1", "telecom-quote-q1-resend-2"]);
    expect(row.emailId).toBe("e2");
    expect(audits.filter((a) => a.action === "resent")).toHaveLength(2);
  });
  it("refuses drafts, answered quotes and other agents' quotes; honours the consent block", async () => {
    expect((await resendQuote(base(repoWith("draft").repo))).ok).toBe(false);
    expect((await resendQuote(base(repoWith("accepted").repo))).ok).toBe(false);
    expect((await resendQuote(base(repoWith("sent").repo, { actor: { id: "other", name: "O", level: "agent" } }))).ok).toBe(false);
    let sent = 0;
    const r = await resendQuote(base(repoWith("sent").repo, { checkRecipient: async () => "unsubscribed", send: async () => { sent++; return { emailId: "x" }; } }));
    expect(r.ok).toBe(false);
    expect(sent).toBe(0);
  });
  it("never re-sends a non-issuable preview", async () => {
    const { repo, row } = repoWith("sent");
    row.document.isPreview = true;
    expect((await resendQuote(base(repo))).ok).toBe(false);
    expect(canEmailQuote(row.document).ok).toBe(false);
  });
});

import { parseQuoteListFilter, QUOTE_LIST_FILTERS, QUOTE_LIST_MODE } from "../telecom/config";

describe("saved quotations filter and branding for all three quotation types", () => {
  it("filters are independent of the campaign switcher and map to stored modes", () => {
    expect(QUOTE_LIST_FILTERS.map((f) => f.label)).toEqual(["All Quotations", "Bell", "Rogers", "TELUS", "TELUS Mobility", "Bell & Rogers"]);
    expect(parseQuoteListFilter(undefined)).toBe("all");
    expect(parseQuoteListFilter("nope")).toBe("all");
    expect(QUOTE_LIST_MODE).toEqual({ bell: "bell", rogers: "rogers", telus: "telus", telusmobility: "telusmobility", both: "compare" });
    expect(parseQuoteListFilter("both")).toBe("both");
  });
  const cases: [QuoteMode, { bell?: ProviderSelection; rogers?: ProviderSelection }][] = [
    ["bell", { bell: { internetId: "bell-on-100" } }],
    ["rogers", { rogers: { internetId: "rogers-1500-fttb" } }],
    ["compare", { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } }],
  ];
  for (const [mode, selections] of cases) {
    it(`${mode}: email text, HTML and PDF carry the standard brand lines`, async () => {
      const d = { ...doc(mode, selections), isPreview: false, previewReason: null };
      expect(d.mode).toBe(mode);
      const line = "Prepared on behalf of Sarsh Solutions, a Bell, Rogers and TELUS Sales Partner.";
      expect(buildQuoteEmailText(d, "A").body).toContain(line);
      expect(buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" })).toContain(line);
      expect(d.brandLines).toContain(line);
      expect(JSON.stringify(d.brandLines)).not.toMatch(/authorized/);
      expect((await renderQuotePdf(d)).subarray(0, 4).toString()).toBe("%PDF");
    }, 30000);
  }
});

describe("Bell $350 sign-up credit on every Bell internet package", () => {
  const credit = (province: "ON" | "AB" | "BC", id: string, extra: ProviderSelection = {}) => {
    const d = doc("bell", { bell: { internetId: id, ...extra } }, province);
    return d.providers[0];
  };
  it("Bell internet shows $350 in month 2 in Ontario only; AB/BC show no credit at all and no 'to be confirmed' message", () => {
    const ids: [("ON" | "AB" | "BC"), string][] = [...bellNet.map((i) => ["ON", i.id] as ["ON", string]), ["AB", "bell-abbc-1500"], ["BC", "bell-abbc-1500"]];
    expect(ids.length).toBe(12);
    for (const [prov, id] of ids) {
      const p = credit(prov, id);
      expect(p.billCredits?.map((c) => c.text) ?? []).toEqual(prov === "ON" ? ["CA$350.00 one-time bill credit applied to your second invoice"] : []);
      expect(p.internetRows.some((r) => r.label === "Promotional credit")).toBe(false);
      expect(p.notes.join(" ")).not.toMatch(/sign-up credit/i);
      expect(p.credits.every((c) => c.applied)).toBe(true);
    }
  });
  it("combined internet + landline: internet credit once, landline credit once", () => {
    const r = q("ON", "bell", { bell: { internetIds: ["bell-on-100"], landlineQty: 3, layout: "combined" } });
    // $350 internet credit plus ONE $150 one-time landline credit (not per line).
    expect(r.quotes[0].credits).toHaveLength(2);
    expect(r.quotes[0].credits[0].label).toMatch(/Internet/);
    expect(r.quotes[0].appliedCreditsCents).toBe(35000 + 15000);
    expect(r.quotes[0].monthlyTotalCents).toBe(Math.round((6495 + 3 * 2871) * 1.13)); // credit never reduces the monthly total
  });
  it("landline alone gets the one-time $150 credit (once, however many lines); Rogers never gets the Bell credit", () => {
    expect(q("ON", "bell", { bell: { landlineQty: 2 } }).quotes[0].appliedCreditsCents).toBe(15000);
    expect(q("ON", "rogers", { rogers: { internetIds: ["rogers-1500-fttb"] } }).quotes[0].appliedCreditsCents).toBe(0);
  });
  it("email text/HTML and PDF carry the credit consistently for individual and combined quotes", async () => {
    const d = { ...doc("compare", { bell: { internetIds: ["bell-on-8000"], landlineQty: 1, layout: "combined" }, rogers: { internetIds: ["rogers-1500-fttb"] } }), isPreview: false, previewReason: null };
    expect(d.providers[0].billCredits?.map((c) => c.text)).toEqual(["CA$350.00 one-time bill credit applied to your second invoice", "CA$150.00 one-time bill credit applied to your second invoice"]);
    const html = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    expect(html).toContain("CA$350.00 one-time bill credit applied to your second invoice");
    expect(html).toContain("CA$600.00 one-time bill credit applied to your bill");
    expect((await renderQuotePdf(d)).subarray(0, 4).toString()).toBe("%PDF");
    expect(d.providers[1].billCredits?.map((c) => c.text)).toEqual(["CA$600.00 one-time bill credit applied to your bill"]);
  }, 30000);
});

describe("internet package benefits (modem + waived installation)", () => {
  const bell = (sel: ProviderSelection, prov: "ON" | "AB" = "ON") => doc("bell", { bell: sel }, prov);
  it("every Bell and Rogers internet option shows modem FREE, the struck-through installation fee ($125.00 Bell, $99.99 Rogers) with FREE, and the credit", () => {
    for (const d of [bell({ internetId: "bell-on-100" }), bell({ internetId: "bell-on-8000" }), bell({ internetId: "bell-abbc-1500" }, "AB"), doc("rogers", { rogers: { internetId: "rogers-1500-fttb" } }), doc("rogers", { rogers: { internetId: "rogers-1500-nonfttb" } })]) {
      const b = d.providers[0].benefits!;
      expect(b.heading).toBe("Included with your internet package");
      const install = d.providers[0].provider === "bell" ? "$125.00" : "$99.99";
      expect(b.items.slice(0, 2)).toEqual([{ label: "Modem included", value: "FREE", free: true }, { label: "Professional installation", strike: install, value: "FREE", free: true }]);
      expect(b.items).toHaveLength(2); // the credit is in its own green box, not repeated here
      // Bell Alberta/BC ("bell-abbc-1500", $75.00) has no credit; every other option has exactly one.
      expect(d.providers[0].billCredits ?? []).toHaveLength(d.providers[0].subtotal === "$75.00" ? 0 : 1);
    }
    expect(doc("rogers", { rogers: { internetId: "rogers-1500-fttb" } }).providers[0].billCredits![0].text).toBe("CA$600.00 one-time bill credit applied to your bill");
    expect(bell({ internetId: "bell-on-100" }).providers[0].billCredits![0].text).toBe("CA$350.00 one-time bill credit applied to your second invoice");
  });
  it("not on landline or mobility options", () => {
    expect(bell({ landlineQty: 2 }).providers[0].benefits).toBeUndefined();
    expect(doc("rogers", { rogers: { mobileLines: [{ planId: "rogers-mobile-40", qty: 2 }] } }).providers[0].benefits).toBeUndefined();
  });
  it("combined internet + landline: benefits once, under the internet option; totals and pricing unchanged", () => {
    const d = bell({ internetIds: ["bell-on-100"], landlineQty: 2, layout: "combined" });
    expect(d.providers).toHaveLength(1);
    expect(d.providers[0].benefits).toBeDefined();
    expect(d.providers[0].monthlyTotal).toBe("$" + (Math.round((6495 + 2 * 2871) * 1.13) / 100).toFixed(2));
    expect(d.providers[0].oneTime).toBeUndefined(); // waived installation is never charged
  });
  it("separate layout: only the internet option carries the benefits", () => {
    const d = bell({ internetIds: ["bell-on-100"], landlineQty: 1, layout: "separate" });
    expect(d.providers.map((p) => !!p.benefits)).toEqual([true, false]);
  });
  it("appears in email text, email HTML and the PDF", async () => {
    const d = { ...doc("compare", { bell: { internetId: "bell-on-100" }, rogers: { internetId: "rogers-1500-fttb" } }), isPreview: false, previewReason: null };
    const t = buildQuoteEmailText(d, "A").body;
    const h = buildQuoteEmailHtml(d, "A", { siteUrl: "https://x.test" });
    for (const b of [t, h]) { expect(b).toContain("Included with your internet package"); expect(b).toContain("Professional installation"); }
    expect(t).toContain("Professional installation - $125.00 FREE");
    expect(t).toContain("Professional installation - $99.99 FREE");
    expect(t).toContain("Modem included - FREE");
    expect(h).toContain("<s style=\"color:#64748b\">$125.00</s>");
    expect(h).toContain("<s style=\"color:#64748b\">$99.99</s>");
    expect(h).toContain("color:#15803d\">FREE</strong>");
    expect((t.match(/Included with your internet package/g) ?? []).length).toBe(2);
    expect((await renderQuotePdf(d)).subarray(0, 4).toString()).toBe("%PDF");
  }, 30000);
});
