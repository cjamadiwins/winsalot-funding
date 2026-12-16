// Quote follow-up scheduling and expiry (pure). Cadence is configuration, not
// a commercial term, but is still passed in so an admin can change it.
import type { QuoteStatus } from "./quote-engine";

export const DEFAULT_FOLLOW_UP_DAYS = [2, 5, 10]; // days after sending

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const OPEN: QuoteStatus[] = ["sent", "delivered", "opened"];

// The next follow-up date for a sent quote, or null once the quote is closed
// (accepted / declined / expired), all follow-ups are done, or the cadence is empty.
export function nextFollowUpDate(args: { status: QuoteStatus; sentOn: string; followUpsDone: number; cadenceDays?: number[] }): string | null {
  const cadence = args.cadenceDays ?? DEFAULT_FOLLOW_UP_DAYS;
  if (!OPEN.includes(args.status)) return null;
  if (args.followUpsDone >= cadence.length) return null;
  return addDays(args.sentOn, cadence[args.followUpsDone]);
}

export function isFollowUpDue(args: { status: QuoteStatus; sentOn: string; followUpsDone: number; today: string; cadenceDays?: number[] }): boolean {
  const next = nextFollowUpDate(args);
  return next !== null && next <= args.today;
}

// Sent quotes past their validity date should be marked expired.
export function shouldExpire(args: { status: QuoteStatus; validUntil: string | null; today: string }): boolean {
  return OPEN.includes(args.status) && args.validUntil !== null && args.validUntil < args.today;
}
