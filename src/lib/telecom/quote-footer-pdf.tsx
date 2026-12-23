import { Link, StyleSheet, Text, View } from "@react-pdf/renderer";
import { TELECOM_PHONE_HREF } from "./config";
import { isFooterPhoneLine, QUOTE_FOOTER_COMPANY, QUOTE_FOOTER_LINES } from "./quote-footer";

// The shared footer block for the quotation PDF (the PDF counterpart of quoteFooterHtml/Text).
const s = StyleSheet.create({
  brand: { fontSize: 16, fontWeight: 700, color: "#1e3a8a" },
  sub: { fontSize: 8, color: "#475569", marginTop: 1 },
});

export function QuoteFooterPdf() {
  return (
    <View>
      <Text style={s.brand}>{QUOTE_FOOTER_COMPANY}</Text>
      {QUOTE_FOOTER_LINES.slice(1).map((l) =>
        isFooterPhoneLine(l)
          ? <Text key={l} style={s.sub}><Link src={TELECOM_PHONE_HREF} style={{ color: "#475569", textDecoration: "underline" }}>{l}</Link></Text>
          : <Text key={l} style={s.sub}>{l}</Text>,
      )}
    </View>
  );
}
