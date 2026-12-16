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
