import { requireLeadgenAdmin } from "@/lib/leadgen-auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import NotificationBell from "@/components/NotificationBell";
import NotificationRefresher from "@/components/crm-ui/NotificationRefresher";
import type { LeadgenNotificationRow } from "@/lib/leadgen-notifications";
import ScriptDockProvider from "@/components/leadgen/script-dock/ScriptDockProvider";
import CrmShell, { type CrmNavItem } from "@/components/crm-ui/CrmShell";
import { loadLeadgenChatUnreadCount } from "@/lib/leadgen-chat-data";
import {
  LayoutDashboard,
  Building2,
  Users,
  CalendarCheck,
  BarChart3,
  Clock,
  CalendarOff,
  MessageSquare,
  Mail,
  UserCog,
  Wallet,
  FileText,
  GraduationCap,
  Gift,
  PhoneCall,
  Target,
  Table2,
  ShieldAlert,
  TrendingUp,
  Link2,
} from "lucide-react";
import { signOutLeadgenAction, markNotificationReadAction, markAllNotificationsReadAction, clearAllNotificationsAction } from "./actions";
import { isTelecomEnabled } from "@/lib/telecom/config";
import { buildTelecomNavGroup } from "@/components/telecom/telecom-nav";
import { getUserTimeZonePreferences, saveUserTimeZonePreferences, resetUserTimeZonePreferences } from "@/lib/user-time-zone-preferences";

const NAV_ITEMS: CrmNavItem[] = [
  { label: "Campaign Workspace", href: "/leadgen/admin/campaign-workspace", icon: <Target /> },
  { label: "Dashboard", href: "/leadgen/admin", icon: <LayoutDashboard /> },
  { label: "Operations Monitoring", href: "/leadgen/admin/monitoring", icon: <ShieldAlert /> },
  { label: "Clients", href: "/leadgen/admin/clients", icon: <Building2 /> },
  { label: "Leads", href: "/leadgen/admin/leads", icon: <Users /> },
  { label: "Opportunity Finder", href: "/leadgen/admin/opportunity-finder", icon: <Target /> },
  { label: "Call List Segments", href: "/leadgen/admin/call-list-segments", icon: <Table2 /> },
  { label: "Client Assignments", href: "/leadgen/admin/assignments", icon: <Link2 /> },
  { label: "Appointments", href: "/leadgen/admin/appointments", icon: <CalendarCheck /> },
  { label: "Appointment Quality", href: "/leadgen/admin/appointment-quality", icon: <ShieldAlert /> },
  { label: "Conversions", href: "/leadgen/admin/conversions", icon: <TrendingUp /> },
  { label: "Sales Bonuses", href: "/leadgen/admin/sales-bonuses", icon: <Gift /> },
  { label: "Performance", href: "/leadgen/admin/performance", icon: <BarChart3 /> },
  { label: "Call Logs", href: "/leadgen/admin/performance/call-notes", icon: <PhoneCall /> },
  { label: "Dialpad Performance", href: "/leadgen/admin/dialpad", icon: <PhoneCall /> },
  { label: "Dialpad Reconciliation", href: "/leadgen/admin/dialpad/reconciliation", icon: <PhoneCall /> },
  { label: "Incentives", href: "/leadgen/admin/incentives", icon: <Gift /> },
  { label: "Attendance", href: "/leadgen/admin/attendance", icon: <Clock /> },
  { label: "Leave Requests", href: "/leadgen/admin/leave-requests", icon: <CalendarOff /> },
  { label: "Chat", href: "/leadgen/admin/chat", icon: <MessageSquare /> },
  { label: "Email Tracking", href: "/leadgen/admin/emails", icon: <Mail /> },
  { label: "Agents", href: "/leadgen/admin/agents", icon: <UserCog /> },
  { label: "Payroll", href: "/leadgen/admin/payroll", icon: <Wallet /> },
  { label: "Templates", href: "/leadgen/admin/templates", icon: <FileText /> },
  { label: "Training", href: "/leadgen/admin/training", icon: <GraduationCap /> },
];

export default async function LeadgenAdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireLeadgenAdmin();
  const supabase = await createSupabaseServerClient();
  const [{ data: notifications }, { count: pendingLeaveCount }, chatUnreadCount, { count: unreadMonitoringCount }, { count: pendingConversionCount }] = await Promise.all([
    supabase.from("leadgen_notifications").select("*").order("created_at", { ascending: false }).limit(20),
    supabase.from("leadgen_leave_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    loadLeadgenChatUnreadCount(supabase, user.id),
    // Operations Monitoring badge - unread escalation notifications the
    // cron sweep wrote (leadgen-monitoring-notifications.ts).
    supabase.from("leadgen_notifications").select("id", { count: "exact", head: true }).eq("is_read", false).ilike("link_path", "/leadgen/admin/monitoring%"),
    // Conversion Tracking badge - client-reported conversions awaiting
    // Admin confirm/reject (see supabase/migrations/20260928020000_leadgen_conversion_tracking.sql).
    supabase.from("leadgen_conversions").select("id", { count: "exact", head: true }).eq("admin_verification_status", "pending_admin_verification"),
  ]);

  // Stays visible until every pending request has been approved or
  // declined - "Keep the Leave Requests navigation badge visible until
  // all pending requests have been reviewed."
  const navItems: CrmNavItem[] = NAV_ITEMS.map((item) => {
    if (item.href === "/leadgen/admin/leave-requests") return { ...item, badgeCount: pendingLeaveCount ?? 0 };
    if (item.href === "/leadgen/admin/chat") return { ...item, badgeCount: chatUnreadCount };
    if (item.href === "/leadgen/admin/monitoring") return { ...item, badgeCount: unreadMonitoringCount ?? 0 };
    if (item.href === "/leadgen/admin/conversions") return { ...item, badgeCount: pendingConversionCount ?? 0 };
    return item;
  });
  // Business Telecom group: static data, no query, and absent entirely
  // unless TELECOM_ENABLED=true.
  if (isTelecomEnabled()) navItems.push(buildTelecomNavGroup(true));

  const timeZonePreferences = await getUserTimeZonePreferences();

  return (
    <div className="crm-theme crm-theme--leadgen">
      <ScriptDockProvider agentName={user.full_name?.trim() || user.email}>
      <CrmShell
        brandTitle="Lead Generation CRM"
        brandSubtitle={
          <>
            Empowering Businesses,
            <br />
            One Solution at a Time.
          </>
        }
        brandLogoSrc="/winsalot-logo.png"
        homeHref="/leadgen/admin"
        navItems={navItems}
        userLabel={user.email}
        signOutAction={signOutLeadgenAction}
        clientLocalTime={{
          initialPreferences: timeZonePreferences,
          saveLocationsAction: saveUserTimeZonePreferences,
          resetLocationsAction: resetUserTimeZonePreferences,
          cardVariant: "photoHero",
        }}
        rightSlot={
          <>
            <NotificationRefresher />
            <NotificationBell
              notifications={(notifications ?? []) as LeadgenNotificationRow[]}
              markReadAction={markNotificationReadAction}
              markAllReadAction={markAllNotificationsReadAction}
              clearAllAction={clearAllNotificationsAction}
            />
          </>
        }
      >
        {children}
      </CrmShell>
      </ScriptDockProvider>
    </div>
  );
}
