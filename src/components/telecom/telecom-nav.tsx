import { ArrowLeft, Banknote, ClipboardList, FileText, Settings, HandCoins, LayoutDashboard, PhoneCall, RadioTower, Send, Smartphone, Tag, Wifi } from "lucide-react";
import type { CrmNavItem } from "@/components/crm-ui/CrmShell";
import { TELECOM_ADMIN_NAV_LINKS, TELECOM_NAV_LINKS } from "@/lib/telecom/config";

const ICONS: Record<string, React.ReactNode> = {
  "/telecom": <LayoutDashboard />,
  "/telecom/bell": <Wifi />,
  "/telecom/rogers": <Smartphone />,
  "/telecom/telus": <RadioTower />,
  "/telecom/telus-mobility": <Smartphone />,
  "/telecom/call-lists": <PhoneCall />,
  "/telecom/pricing": <Tag />,
  "/telecom/quotes": <FileText />,
  "/telecom/orders": <ClipboardList />,
  "/telecom/submissions": <Send />,
  "/telecom/sales": <HandCoins />,
  "/telecom/commissions": <Banknote />,
  "/telecom/settings": <Settings />,
};

// The collapsible "Business Telecom" sidebar section. Used by the Lead Gen
// admin/agent layouts (as one extra group) and the telecom layout. Pure
// static data - no queries, no per-navigation cost.
// Admins also get the Commission Dashboard and Partner Settings links; agents
// never do (those pages are admin-only at the database, server and UI level),
// and the agent-facing sales page is relabelled because it shows no earnings.
export function buildTelecomNavGroup(isAdmin = false): CrmNavItem {
  const links = [
    ...TELECOM_NAV_LINKS.map((l) => (!isAdmin && l.href === "/telecom/sales" ? { ...l, label: "Sales Pipeline" } : l)),
    ...(isAdmin ? TELECOM_ADMIN_NAV_LINKS : []),
  ];
  return {
    label: "Business Telecom",
    href: "group:business-telecom",
    icon: <RadioTower />,
    children: links.map((l) => ({ label: l.label, href: l.href, icon: ICONS[l.href] ?? <LayoutDashboard /> })),
  };
}

export function buildTelecomOnlyNav(backHref: string, isAdmin = false): CrmNavItem[] {
  return [{ label: "Back to Lead Generation", href: backHref, icon: <ArrowLeft /> }, buildTelecomNavGroup(isAdmin)];
}
