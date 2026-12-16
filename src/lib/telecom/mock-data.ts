// SAMPLE DATA ONLY for local UI development. Fictional figures, no real
// customers. Replaced by telecom_* tables once the schema is approved.
import type { CommissionEntry } from "./commission";
import type { TelecomMainStage } from "./pipeline";
import type { ProviderKey } from "./catalogue";

export const MOCK_PIPELINE_COUNTS: Record<ProviderKey, Partial<Record<TelecomMainStage, number>>> = {
  bell: { new_lead: 40, contacted: 22, interested: 11, quote_sent: 7, customer_accepted: 3, submitted_to_partner: 2, order_confirmed: 1, service_activated: 1 },
  rogers: { new_lead: 31, contacted: 15, interested: 8, quote_sent: 5, customer_accepted: 2, submitted_to_partner: 1 },
};

export const MOCK_COMMISSION_ENTRIES: CommissionEntry[] = [
  { provider: "bell", status: "received", cents: 10000 },
  { provider: "bell", status: "earned", cents: 5000 },
  { provider: "bell", status: "expected", cents: 15000 },
  { provider: "bell", status: "charged_back", cents: 2500 },
  { provider: "rogers", status: "expected", cents: 7500 },
];

import type { ReferralMilestoneDates, SubmissionStatus } from "./submission";

export const MOCK_SUBMISSIONS: { ref: string; provider: ProviderKey; business: string; city: string; status: SubmissionStatus; quoteRef: string; milestones: ReferralMilestoneDates }[] = [
  { ref: "SUB-0001", provider: "bell", business: "Sample Bakery Ltd.", city: "Toronto", status: "pending_approval", quoteRef: "WQ-2026-000001", milestones: {} },
  { ref: "SUB-0002", provider: "rogers", business: "Example Dental Inc.", city: "Mississauga", status: "sent", quoteRef: "WQ-2026-000002", milestones: { submitted: "2026-12-10", sale_confirmed: "2026-12-12", installed: "2026-12-15" } },
  { ref: "SUB-0003", provider: "bell", business: "Demo Auto Repair", city: "Ottawa", status: "draft", quoteRef: "WQ-2026-000003", milestones: {} },
];

export const MOCK_CALL_LISTS: { name: string; provider: ProviderKey; province: string; leads: number; called: number; dncExcluded: number }[] = [
  { name: "Bell - Ontario small business", provider: "bell", province: "ON", leads: 250, called: 64, dncExcluded: 9 },
  { name: "Rogers - Ontario mobility", provider: "rogers", province: "ON", leads: 180, called: 41, dncExcluded: 6 },
];

// SAMPLE partner-commission ledger (ADMIN-ONLY pages). Fictional.
import type { PartnerPayment, PartnerSale } from "./partner-commission";
const mkSales = (n: number, month: string, status: PartnerSale["status"] = "confirmed"): PartnerSale[] =>
  Array.from({ length: n }, (_, i) => ({ id: `s-${month}-${status}-${i}`, provider: "bell" as const, status, confirmedOn: `${month}-${String(Math.min(i + 1, 28)).padStart(2, "0")}`, adjustmentCents: 0 }));
export const MOCK_PARTNER_SALES: PartnerSale[] = [
  ...mkSales(8, "2026-10"),
  ...mkSales(12, "2026-11"),
  ...mkSales(1, "2026-11", "cancelled"),
  ...mkSales(6, "2026-12"),
  ...mkSales(3, "2026-12", "pending"),
];
export const MOCK_PARTNER_PAYMENTS: PartnerPayment[] = [
  { id: "p1", provider: "bell", receivedOn: "2026-11-20", forMonth: "2026-10", amountCents: 60000, statementRef: "STMT-1010" },
  { id: "p2", provider: "bell", receivedOn: "2026-12-10", forMonth: "2026-11", amountCents: 100000, statementRef: "STMT-1111" },
];
