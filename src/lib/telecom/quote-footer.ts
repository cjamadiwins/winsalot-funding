// THE standard footer for every customer-facing telecom document: quotations (PDF, HTML and
// plain-text email) and order emails, for Bell, Rogers and TELUS alike (internet, mobility,
// landline, residential). One definition, so a wording change is made here and nowhere else.
// Provider logos, brand colours and pricing are NOT part of the footer and stay per provider.
import { TELECOM_PHONE_DISPLAY, TELECOM_PHONE_HREF } from "./config";

export const QUOTE_FOOTER_COMPANY = "Winsalot Corp.";
// Lines below the company name (a blank line / gap separates the two groups).
export const QUOTE_FOOTER_DETAIL_LINES: readonly string[] = [
  "On behalf of Sarsh Solutions",
  "Bell, Rogers and TELUS Sales Partner",
  TELECOM_PHONE_DISPLAY,
];
export const QUOTE_FOOTER_LINES: readonly string[] = [QUOTE_FOOTER_COMPANY, ...QUOTE_FOOTER_DETAIL_LINES];

export const isFooterPhoneLine = (line: string): boolean => line === TELECOM_PHONE_DISPLAY;

// Plain text: company, a blank line, then the detail lines.
export function quoteFooterText(): string[] {
  return [QUOTE_FOOTER_COMPANY, "", ...QUOTE_FOOTER_DETAIL_LINES];
}

// HTML (email): escaped lines joined by <br>, the phone number as a tap-to-call link.
export function quoteFooterHtml(esc: (v: string) => string): string {
  const detail = QUOTE_FOOTER_DETAIL_LINES
    .map((l) => (isFooterPhoneLine(l) ? `<a href="${TELECOM_PHONE_HREF}" style="color:inherit;text-decoration:underline">${esc(l)}</a>` : esc(l)))
    .join("<br>");
  return `${esc(QUOTE_FOOTER_COMPANY)}<br><br>${detail}`;
}
