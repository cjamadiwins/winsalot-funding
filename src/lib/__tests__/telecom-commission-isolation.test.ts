import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

// Structural guard: partner commission data may only be reached from
// admin-only pages. Agents and clients must have no code path to it.
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

const ADMIN_ONLY = ["src/app/telecom/commissions/page.tsx", "src/app/telecom/settings/page.tsx", "src/app/telecom/promotions/page.tsx"];
// The server-actions file legitimately wires commission operations; each one is checked below.
const ACTIONS = "src/app/telecom/actions.ts";

describe("partner commission isolation", () => {
  const files = [...walk("src/app/telecom"), ...walk("src/components/telecom")].filter((f) => /\.(tsx?|ts)$/.test(f));
  it("only the admin pages import the partner commission module or its sample ledger", () => {
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      if (ADMIN_ONLY.includes(f) || f === ACTIONS) continue;
      expect(src, f).not.toMatch(/partner-commission|MOCK_PARTNER_/);
    }
  });
  it("every admin-only page enforces requireTelecomAdmin", () => {
    for (const f of ADMIN_ONLY) expect(readFileSync(f, "utf8"), f).toMatch(/await requireTelecomAdmin\(\)/);
  });
  it("agent-visible telecom pages never render commission amounts", () => {
    for (const f of files) {
      if (ADMIN_ONLY.includes(f)) continue;
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/MOCK_COMMISSION_ENTRIES|summarizeCommissions|commission received|Net commission/i);
    }
  });
  it("every commission / approval / settings server action authorises as admin", () => {
    const src = readFileSync(ACTIONS, "utf8");
    for (const fn of ["approveReferralAction", "rejectReferralAction", "forwardReferralAction", "recordMilestoneAction", "savePartnerEmailsAction", "recordPartnerPaymentAction", "saveCommissionSettingsAction", "cancelCommissionSaleAction", "savePromotionAction", "setCampaignLinkAction"]) {
      const body = src.slice(src.indexOf(`export async function ${fn}`)).split("\nexport async function ")[0].split("\nexport async function")[0];
      expect(body, fn).toMatch(/await actor\(true\)/);
    }
    // the only actions open to agents are quote save/email and referral submission
    for (const fn of ["saveQuoteAction", "submitReferralAction", "recordQuoteResponseAction", "recordFollowUpAction"]) expect(src.slice(src.indexOf(`export async function ${fn}`)), fn).toMatch(/await actor\(false\)/);
  });
  it("the corporate partner module is independent of payroll and agent incentives", () => {
    const src = readFileSync("src/lib/telecom/partner-commission.ts", "utf8");
    const imports = src.split("\n").filter((l) => l.startsWith("import "));
    expect(imports.every((l) => /\.\/catalogue/.test(l))).toBe(true);
    expect(src).not.toMatch(/from "[^"]*(payroll|incentive)/);
  });
});
