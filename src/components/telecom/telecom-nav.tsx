import { ArrowLeft, FileText, HandCoins, LayoutDashboard, PhoneCall, RadioTower, Send, Smartphone, Tag, Wifi } from "lucide-react";
import type { CrmNavItem } from "@/components/crm-ui/CrmShell";
import { TELECOM_NAV_LINKS } from "@/lib/telecom/config";

const ICONS: Record<string, React.ReactNode> = {
  "/telecom": <LayoutDashboard />,
  "/telecom/bell": <Wifi />,
  "/telecom/rogers": <Smartphone />,
  "/telecom/call-lists": <PhoneCall />,
  "/telecom/pricing": <Tag />,
  "/telecom/quotes": <FileText />,
  "/telecom/submissions": <Send />,
  "/telecom/sales": <HandCoins />,
};

// The collapsible "Business Telecom" sidebar section. Used by the Lead Gen
// admin/agent layouts (as one extra group) and the telecom layout. Pure
// static data - no queries, no per-navigation cost.
export function buildTelecomNavGroup(): CrmNavItem {
  return {
    label: "Business Telecom",
    href: "group:business-telecom",
    icon: <RadioTower />,
    children: TELECOM_NAV_LINKS.map((l) => ({ label: l.label, href: l.href, icon: ICONS[l.href] ?? <LayoutDashboard /> })),
  };
}

export function buildTelecomOnlyNav(backHref: string): CrmNavItem[] {
  return [{ label: "Back to Lead Generation", href: backHref, icon: <ArrowLeft /> }, buildTelecomNavGroup()];
}
