import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { MOCK_CATALOGUE } from "@/lib/telecom/catalogue";
import { buildQuoteDocument } from "@/lib/telecom/quote-document";
import { renderQuotePdf } from "@/lib/telecom/quote-pdf";
import { loadPromotions } from "@/lib/telecom/promotions-store";
import { parseQuoteBody } from "@/lib/telecom/quote-request";

// Stateless PDF download. The body carries only selections and customer
// details; prices, taxes and credits are recomputed here from the catalogue,
// so a tampered request cannot change what the PDF says. Nothing is stored.
export async function POST(request: Request) {
  await requireTelecomUser();
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const parsed = parseQuoteBody(json);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const today = new Date().toISOString().slice(0, 10);
  const doc = buildQuoteDocument({
    ref: "PREVIEW",
    issuedOn: today,
    validityDays: null,
    customer: parsed.value.customer,
    input: { ...parsed.value.input, asOf: today },
    catalogue: MOCK_CATALOGUE,
    promotions: await loadPromotions(getSupabaseAdmin()),
    telusBusinessConfirmed: parsed.value.telusBusinessConfirmed,
  });
  const pdf = await renderQuotePdf(doc);
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="winsalot-quotation-${today}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
