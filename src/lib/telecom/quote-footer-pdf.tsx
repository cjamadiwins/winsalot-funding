import { Link, StyleSheet, Text, View } from "@react-pdf/renderer";
import { TELECOM_PHONE_HREF } from "./config";
import { isFooterPhoneLine, QUOTE_FOOTER_COMPANY, QUOTE_FOOTER_DETAIL_LINES } from "./quote-footer";

// The shared footer block for the quotation PDF (the PDF counterpart of quoteFooterHtml/Text).
const s = StyleSheet.create({
  company: { fontSize: 10, fontWeight: 700, color: "#1e3a8a" },
  line: { fontSize: 8, color: "#475569", marginTop: 1 },
});

export function QuoteFooterPdf() {
  return (
    <View>
      <Text style={s.company}>{QUOTE_FOOTER_COMPANY}</Text>
      <Text style={{ fontSize: 5 }}> </Text>
      {QUOTE_FOOTER_DETAIL_LINES.map((l) =>
        isFooterPhoneLine(l)
          ? <Text key={l} style={s.line}><Link src={TELECOM_PHONE_HREF} style={{ color: "#475569", textDecoration: "underline" }}>{l}</Link></Text>
          : <Text key={l} style={s.line}>{l}</Text>,
      )}
    </View>
  );
}
