// Business Telecom sales pipeline: stages and transition rules (pure).
export const TELECOM_PIPELINE_STAGES = [
  "new_lead",
  "contacted",
  "interested",
  "quote_sent",
  "customer_accepted",
  "submitted_to_partner",
  "order_confirmed",
  "service_activated",
  "commission_received",
] as const;

export const TELECOM_SIDE_STAGES = ["follow_up", "cancelled", "rejected", "service_unavailable"] as const;

export type TelecomMainStage = (typeof TELECOM_PIPELINE_STAGES)[number];
export type TelecomSideStage = (typeof TELECOM_SIDE_STAGES)[number];
export type TelecomStage = TelecomMainStage | TelecomSideStage;

export const TELECOM_STAGE_LABELS: Record<TelecomStage, string> = {
  new_lead: "New Lead",
  contacted: "Contacted",
  interested: "Interested",
  quote_sent: "Quote Sent",
  customer_accepted: "Customer Accepted",
  submitted_to_partner: "Submitted to Partner",
  order_confirmed: "Order Confirmed",
  service_activated: "Service Activated",
  commission_received: "Commission Received",
  follow_up: "Follow-up",
  cancelled: "Cancelled",
  rejected: "Rejected",
  service_unavailable: "Service Unavailable",
};

const TERMINAL: TelecomStage[] = ["commission_received", "cancelled", "rejected", "service_unavailable"];

export function isTerminalStage(s: TelecomStage): boolean {
  return TERMINAL.includes(s);
}

export function isTelecomStage(v: string): v is TelecomStage {
  return v in TELECOM_STAGE_LABELS;
}

// Pre-submission stages can move forward by any number of steps (an agent may
// log a call that jumps straight to "interested"), but never backwards on the
// main track. Anything non-terminal may go to a side stage; follow_up can
// return to any pre-submission stage. Partner-side stages (submitted onward)
// advance one step at a time so partner/commission records stay consistent.
export function allowedNextStages(from: TelecomStage): TelecomStage[] {
  if (isTerminalStage(from)) return [];
  if (from === "follow_up") return ["contacted", "interested", "quote_sent", "cancelled", "rejected"];
  const idx = TELECOM_PIPELINE_STAGES.indexOf(from as TelecomMainStage);
  const submittedIdx = TELECOM_PIPELINE_STAGES.indexOf("submitted_to_partner");
  const forward: TelecomStage[] =
    idx < submittedIdx - 1
      ? TELECOM_PIPELINE_STAGES.slice(idx + 1, submittedIdx)
      : [TELECOM_PIPELINE_STAGES[idx + 1]];
  const side: TelecomStage[] = ["follow_up", "cancelled", "rejected"];
  if (idx < submittedIdx) side.push("service_unavailable");
  return [...forward, ...side];
}

export function canTransition(from: TelecomStage, to: TelecomStage): boolean {
  return allowedNextStages(from).includes(to);
}
