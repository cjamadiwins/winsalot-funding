// THE standard footer for every customer-facing telecom quotation (Bell, Rogers, TELUS;
// internet, mobility, landline and residential; PDF, HTML email and plain-text email).
// One definition, so a wording change is made here and nowhere else. Provider logos, brand
// colours and pricing are NOT part of the footer and stay per provider.
import { TELECOM_PHONE_DISPLAY, TELECOM_PHONE_HREF } from "./config";

export const QUOTE_FOOTER_COMPANY = "Winsalot Corp.";
export const QUOTE_FOOTER_PARTNER_LINE = "Prepared on behalf of Sarsh Solutions, a Bell, Rogers and TELUS Sales Partner.";
export const QUOTE_FOOTER_LINES: readonly string[] = [QUOTE_FOOTER_COMPANY, TELECOM_PHONE_DISPLAY, QUOTE_FOOTER_PARTNER_LINE];

export const isFooterPhoneLine = (line: string): boolean => line === TELECOM_PHONE_DISPLAY;

// Plain text: one line each.
export function quoteFooterText(): string[] {
  return [...QUOTE_FOOTER_LINES];
}

// HTML (email): escaped lines joined by <br>, the phone number as a tap-to-call link.
export function quoteFooterHtml(esc: (v: string) => string): string {
  return QUOTE_FOOTER_LINES
    .map((l) => (isFooterPhoneLine(l) ? `<a href="${TELECOM_PHONE_HREF}" style="color:inherit;text-decoration:underline">${esc(l)}</a>` : esc(l)))
    .join("<br>");
}
