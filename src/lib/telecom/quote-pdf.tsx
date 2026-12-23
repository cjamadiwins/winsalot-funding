import "server-only";
import { Document, Page, Text, View, Image, Link, StyleSheet, renderToBuffer } from "@react-pdf/renderer";
import { WINSALOT_LOGO_DATA_URI } from "@/lib/winsalot-logo-base64";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROGERS_XFINITY_LOGO_ASPECT, ROGERS_XFINITY_LOGO_ASSET, TELECOM_LOGO_ASPECT, TELECOM_LOGO_ASSETS, TELUS_GREEN, TELECOM_PHONE_DISPLAY, TELECOM_PHONE_HREF, TELECOM_PHONE_LINE } from "./config";
import { dealerNoticeFor, standardBrandLines, type QuoteDocument, type QuoteDocProvider } from "./quote-document";

// Customer quotation PDF. Winsalot Corp. is the primary brand; each provider
// section carries its own accent colour and its logo ONLY when an approved
// logo asset has been configured (otherwise a coloured name bar).
const s = StyleSheet.create({
  page: { padding: 40, paddingBottom: 64, fontSize: 9.5, fontFamily: "Helvetica", color: "#1e293b" },
  header: { flexDirection: "row", justifyContent: "space-between", marginBottom: 14 },
  brandRow: { flexDirection: "row", alignItems: "center" },
  logo: { width: 34, height: 34, marginRight: 8 },
  brand: { fontSize: 16, fontWeight: 700, color: "#1e3a8a" },
  title: { fontSize: 16, fontWeight: 700, textAlign: "right" },
  meta: { fontSize: 8.5, color: "#475569", textAlign: "right", marginTop: 2 },
  banner: { backgroundColor: "#fef3c7", borderWidth: 1, borderColor: "#f59e0b", padding: 6, marginBottom: 10, fontSize: 8.5, color: "#92400e" },
  sectionTitle: { fontSize: 11, fontWeight: 700, color: "#1e3a8a", marginTop: 10, marginBottom: 5, borderBottomWidth: 1, borderBottomColor: "#dbeafe", paddingBottom: 3 },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  field: { width: "50%", marginBottom: 5, paddingRight: 8 },
  label: { fontSize: 7.5, color: "#94a3b8" },
  value: { fontSize: 9.5, marginTop: 1 },
  provBar: { flexDirection: "row", alignItems: "center", padding: 6, marginTop: 10 },
  provName: { fontSize: 12, fontWeight: 700, color: "#ffffff" },
  provLogo: { height: 26, marginRight: 8 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
  total: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4, borderTopWidth: 1, borderTopColor: "#cbd5e1", marginTop: 3, fontWeight: 700 },
  promo: { borderWidth: 1, padding: 6, marginTop: 6 },
  brandSub: { fontSize: 8, color: "#475569", marginTop: 1 },
  small: { fontSize: 8, color: "#475569", lineHeight: 1.4, marginTop: 3 },
  footer: { position: "absolute", bottom: 22, left: 40, right: 40, textAlign: "center", fontSize: 7, color: "#94a3b8", borderTopWidth: 1, borderTopColor: "#e2e8f0", paddingTop: 5 },
});

const logoCache = new Map<string, { data: Buffer; format: "jpg" }>();
function logoSource(provider: QuoteDocProvider["provider"], brand?: "xfinity") {
  const asset = brand === "xfinity" ? ROGERS_XFINITY_LOGO_ASSET : TELECOM_LOGO_ASSETS[provider];
  if (!asset) return null;
  let hit = logoCache.get(asset);
  if (!hit) {
    try { hit = { data: readFileSync(join(process.cwd(), "public", asset)), format: "jpg" }; } catch { return null; }
    logoCache.set(asset, hit);
  }
  return hit;
}

function Provider({ p }: { p: QuoteDocProvider }) {
  const logo = logoSource(p.provider, p.brand);
  const logoH = p.brand === "xfinity" ? 44 : 26;
  const logoW = logoH * (p.brand === "xfinity" ? ROGERS_XFINITY_LOGO_ASPECT : TELECOM_LOGO_ASPECT[p.provider]);
  return (
    <View wrap={false}>
      {logo ? (
        // Original-colour logo on white, with the provider accent as a rule - never recoloured.
        <View style={[s.provBar, { backgroundColor: "#ffffff", borderBottomWidth: 2, borderBottomColor: p.accent, paddingHorizontal: 0 }]}>
          {/* eslint-disable-next-line jsx-a11y/alt-text */}
          <Image src={logo} style={[s.provLogo, { height: logoH, width: logoW }]} />
          <Text style={[s.provName, { color: p.accent }]}>{p.providerName}</Text>
          {p.provider === "telus" || p.provider === "telusmobility" ? <View style={{ position: "absolute", left: 0, right: 0, bottom: -2, height: 2, backgroundColor: TELUS_GREEN }} /> : null}
        </View>
      ) : (
        <View style={[s.provBar, { backgroundColor: p.accent }]}>
          <Text style={s.provName}>{p.providerName}</Text>
        </View>
      )}
      {(p.optionCount ?? 1) > 1 ? <Text style={[s.small, { fontWeight: 700, marginTop: 4 }]}>Option {p.optionIndex} of {p.optionCount}{p.optionLabel ? ` - ${p.optionLabel}` : ""}</Text> : null}
      {p.internetRows.map((r) => (
        <View key={r.label} style={s.row}><Text>{r.label}</Text><Text>{r.value}</Text></View>
      ))}
      {p.bundleNotice ? (
        <View style={{ marginTop: 6, padding: 6, backgroundColor: "#fffbeb", borderLeftWidth: 2, borderLeftColor: "#b45309" }}>
          <Text style={{ fontSize: 8.5, color: "#78350f" }}>{p.bundleNotice}</Text>
        </View>
      ) : null}
      {p.residentialNotice ? (
        <View style={{ marginTop: 6, padding: 6, backgroundColor: "#f8fafc", borderLeftWidth: 2, borderLeftColor: p.accent }}>
          <Text style={{ fontSize: 8.5, color: "#334155" }}>{p.residentialNotice}</Text>
        </View>
      ) : null}
      {p.mobilityNotice ? (
        <View style={{ marginTop: 6, padding: 6, backgroundColor: "#f8fafc", borderLeftWidth: 2, borderLeftColor: p.accent }}>
          <Text style={{ fontSize: 8.5, color: "#334155" }}>{p.mobilityNotice}</Text>
        </View>
      ) : null}
      {p.benefits ? (
        <View style={{ marginTop: 6, padding: 6, backgroundColor: "#f8fafc", borderLeftWidth: 2, borderLeftColor: p.accent }}>
          <Text style={{ fontSize: 9, fontWeight: 700, marginBottom: 2 }}>{p.benefits.heading}</Text>
          {p.benefits.items.map((i) => (
            <Text key={i.label} style={{ fontSize: 8.5 }}>
              {`${i.label} - `}
              {i.strike ? <Text style={{ textDecoration: "line-through", color: "#64748b" }}>{i.strike}</Text> : null}
              {i.strike ? " " : ""}
              <Text style={{ color: i.free ? "#15803d" : "#1e293b", fontWeight: 700 }}>{i.value}</Text>
            </Text>
          ))}
        </View>
      ) : null}
      {(p.planDetails ?? []).map((d) => (
        <View key={d.plan} style={{ marginTop: 5 }}>
          <Text style={{ fontSize: 9, fontWeight: 700 }}>{d.plan}</Text>
          {d.features.map((f) =>
            f.highlight ? (
              <Text key={f.text} style={{ fontSize: 9, fontWeight: 700, color: "#14532d", backgroundColor: "#ecfdf5", borderLeftWidth: 2, borderLeftColor: "#15803d", paddingVertical: 2, paddingHorizontal: 5, marginTop: 2 }}>{`* ${f.text}`}</Text>
            ) : (
              <Text key={f.text} style={{ fontSize: 8.5, color: "#334155" }}>{`- ${f.text}`}</Text>
            ),
          )}
        </View>
      ))}
      {p.lines.map((l) => (
        <View key={l.label} style={s.row}><Text>{l.label} x {l.qty}</Text><Text>{l.total}</Text></View>
      ))}
      {p.discounts.map((d) => (
        <View key={d.label} style={s.row}><Text>{d.label}</Text><Text>{d.amount}</Text></View>
      ))}
      <View style={[s.row, { borderTopWidth: 1, borderTopColor: "#e2e8f0", marginTop: 2 }]}><Text>Monthly price (before tax)</Text><Text>{p.subtotal}</Text></View>
      {p.taxes.map((t) => (
        <View key={t.name} style={s.row}><Text>{t.name}</Text><Text>{t.amount}</Text></View>
      ))}
      <View style={s.total}><Text>Monthly total (after tax)</Text><Text>{p.monthlyTotal}</Text></View>
      {p.oneTime ? (
        <View>
          <Text style={[s.small, { fontWeight: 700 }]}>One-time charges</Text>
          {p.oneTime.rows.map((r) => <View key={r.label} style={s.row}><Text>{r.label}</Text><Text>{r.amount}</Text></View>)}
          {p.oneTime.taxes.map((t) => <View key={t.name} style={s.row}><Text>{t.name}</Text><Text>{t.amount}</Text></View>)}
          <View style={s.total}><Text>One-time total (incl. tax)</Text><Text>{p.oneTime.total}</Text></View>
        </View>
      ) : null}
      {(p.billCredits ?? []).map((c) => (
        <View key={c.text} style={{ marginTop: 6, padding: 6, backgroundColor: "#ecfdf5", borderWidth: 1.5, borderColor: "#15803d" }}>
          <Text style={{ fontSize: 10, fontWeight: 700, color: "#15803d" }}>{c.text}</Text>
          <Text style={{ fontSize: 8, color: "#14532d", marginTop: 1 }}>{c.note}</Text>
        </View>
      ))}
      {p.term ? <Text style={s.small}>{p.term}</Text> : null}
      {p.credits.map((c) => <Text key={c.text} style={s.small}>{c.text}</Text>)}
      {(p.promotions ?? []).map((n) => <Text key={n.id} style={s.small}>{n.detail}</Text>)}
      {p.savingsText ? <Text style={s.small}>{p.savingsText}</Text> : null}
      {p.notes.map((n) => <Text key={n} style={s.small}>Note: {n}</Text>)}
    </View>
  );
}

export function QuotePdf({ doc }: { doc: QuoteDocument }) {
  const c = doc.customer;
  return (
    <Document title={`Quotation ${doc.ref}`} author="Winsalot Corp.">
      <Page size="LETTER" style={s.page}>
        <View style={s.header}>
          <View style={[s.brandRow, { maxWidth: 330 }]}>
            {/* eslint-disable-next-line jsx-a11y/alt-text */}
            <Image src={WINSALOT_LOGO_DATA_URI} style={s.logo} />
            <View>
              <Text style={s.brand}>{standardBrandLines(doc)[0]}</Text>
              {standardBrandLines(doc).slice(1).map((l) => l === TELECOM_PHONE_LINE
                ? <Text key={l} style={s.brandSub}>Tel: <Link src={TELECOM_PHONE_HREF} style={{ color: "#475569", textDecoration: "underline" }}>{TELECOM_PHONE_DISPLAY}</Link></Text>
                : <Text key={l} style={s.brandSub}>{l}</Text>)}
            </View>
          </View>
          <View>
            <Text style={s.title}>{doc.request?.addressType === "residential" ? "Residential Quotation" : "Business Quotation"}</Text>
            <Text style={s.meta}>{doc.ref}</Text>
            <Text style={s.meta}>Issued {doc.issuedOn}{doc.validUntil ? ` - valid until ${doc.validUntil}` : ""}</Text>
          </View>
        </View>
        {doc.isPreview ? <Text style={s.banner}>PREVIEW - NOT FOR ISSUE. {doc.previewReason}</Text> : null}

        <Text style={s.sectionTitle}>Prepared for</Text>
        <View style={s.grid}>
          {[...(c.businessName ? [["Business", c.businessName]] : []), ["Contact", c.contactName], ["Email", c.email], ["Phone", c.phone], ["Service address", `${c.serviceAddress}${c.city ? `, ${c.city}` : ""}`], ["Province", doc.province], ...(doc.request?.addressType === "residential" ? [["Address type", "Residential"]] : [])].map(([l, v]) => (
            <View key={l} style={s.field}><Text style={s.label}>{l}</Text><Text style={s.value}>{v}</Text></View>
          ))}
        </View>

        <Text style={s.sectionTitle}>{doc.providers.length > 1 ? "Your options" : "Your quotation"}</Text>
        {doc.alternativesNote ? <Text style={[s.small, { fontWeight: 700 }]}>{doc.alternativesNote}</Text> : null}
        {doc.providers.map((p, i) => <Provider key={`${p.provider}-${i}`} p={p} />)}
        {doc.comparison ? <Text style={[s.small, { marginTop: 8, fontWeight: 700 }]}>{doc.comparison}</Text> : null}

        <Text style={[s.small, { marginTop: 14 }]}>{doc.disclaimer}</Text>
        <Text style={s.footer} fixed>{dealerNoticeFor(doc)}</Text>
      </Page>
    </Document>
  );
}

export async function renderQuotePdf(doc: QuoteDocument): Promise<Buffer> {
  return renderToBuffer(<QuotePdf doc={doc} />);
}
