import { requireLeadgenAgent } from "@/lib/leadgen-auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import NotificationBell from "@/components/NotificationBell";
import NotificationRefresher from "@/components/crm-ui/NotificationRefresher";
import type { LeadgenNotificationRow } from "@/lib/leadgen-notifications";
import CrmShell, { type CrmNavItem } from "@/components/crm-ui/CrmShell";
import { loadLeadgenChatUnreadCount } from "@/lib/leadgen-chat-data";
import ScriptDockProvider from "@/components/leadgen/script-dock/ScriptDockProvider";
import { reportLeadgenScriptStateAction } from "./leadgen-script-status-actions";
import AgentActivityMonitor from "@/components/agent-activity/AgentActivityMonitor";
import type { LeadgenAgentAttendanceRow } from "@/lib/leadgen-types";
import { pollLeadgenAgentActivityAction, acknowledgeLeadgenIdleWarningAction } from "./leadgen-activity-actions";
import {
  LayoutDashboard,
  Users,
  UserPlus,
  CalendarCheck,
  CalendarDays,
  CalendarOff,
  MessageSquare,
  Mail,
  BarChart3,
  TrendingUp,
  GraduationCap,
  Wallet,
  PhoneCall,
  Target,
  Table2,
  HandCoins,
  ClipboardCheck,
} from "lucide-react";
import { signOutLeadgenAgentAction, markNotificationReadAction, markAllNotificationsReadAction, clearAllNotificationsAction } from "./actions";
import { isTelecomEnabled } from "@/lib/telecom/config";
import { buildTelecomNavGroup } from "@/components/telecom/telecom-nav";
import { getTelecomAgentAccess } from "@/lib/telecom-auth";
import { getUserTimeZonePreferences, saveUserTimeZonePreferences, resetUserTimeZonePreferences } from "@/lib/user-time-zone-preferences";

const NAV_ITEMS: CrmNavItem[] = [
  { label: "Dashboard", href: "/leadgen/agent", icon: <LayoutDashboard /> },
  { label: "Campaign Workspace", href: "/leadgen/agent/campaigns", icon: <Target /> },
  { label: "My Leads", href: "/leadgen/agent/leads", icon: <Users /> },
  { label: "My Opportunities", href: "/leadgen/agent/my-opportunities", icon: <Target /> },
  { label: "My Call Lists", href: "/leadgen/agent/call-list-segments", icon: <Table2 /> },
  { label: "Add Lead", href: "/leadgen/agent/leads/new", icon: <UserPlus /> },
  { label: "Call Log", href: "/leadgen/agent/call-log", icon: <PhoneCall /> },
  { label: "My Appointments", href: "/leadgen/agent/appointments", icon: <CalendarCheck /> },
  { label: "Appointment Approvals", href: "/leadgen/agent/appointment-approvals", icon: <ClipboardCheck /> },
  { label: "Conversions", href: "/leadgen/agent/conversions", icon: <HandCoins /> },
  { label: "My Attendance", href: "/leadgen/agent/my-attendance", icon: <CalendarDays /> },
  { label: "Leave Requests", href: "/leadgen/agent/leave-requests", icon: <CalendarOff /> },
  { label: "Chat", href: "/leadgen/agent/chat", icon: <MessageSquare /> },
  { label: "Email Tracking", href: "/leadgen/agent/emails", icon: <Mail /> },
  { label: "My Performance", href: "/leadgen/agent/performance", icon: <BarChart3 /> },
  { label: "Monthly Performance", href: "/leadgen/agent/performance/monthly", icon: <TrendingUp /> },
  { label: "Dialpad Performance", href: "/leadgen/agent/dialpad", icon: <PhoneCall /> },
  { label: "Training", href: "/leadgen/agent/training", icon: <GraduationCap /> },
  { label: "My Pay", href: "/leadgen/agent/pay", icon: <Wallet /> },
];

export default async function LeadgenAgentLayout({ children }: { children: React.ReactNode }) {
  const user = await requireLeadgenAgent();
  const agentDisplayName = user.full_name.trim() || "Winsalot Agent";
  const supabase = await createSupabaseServerClient();
  const telecomEnabled = isTelecomEnabled();
  const [{ data: notifications }, chatUnreadCount, { data: openShift }, hasTelecomAccess] = await Promise.all([
    supabase.from("leadgen_notifications").select("*").order("created_at", { ascending: false }).limit(20),
    loadLeadgenChatUnreadCount(supabase, user.id),
    supabase
      .from("leadgen_agent_attendance")
      .select("*")
      .eq("agent_id", user.id)
      .is("clock_out", null)
      .order("clock_in", { ascending: false })
      .limit(1)
      .maybeSingle(),
    // Only runs (one primary-key lookup, in parallel) when telecom is
    // switched on; with the flag off this adds no query at all.
    telecomEnabled ? getTelecomAgentAccess(user.id) : Promise.resolve(false),
  ]);
  const navItems: CrmNavItem[] = NAV_ITEMS.map((item) =>
    item.href === "/leadgen/agent/chat" ? { ...item, badgeCount: chatUnreadCount } : item
  );
  if (telecomEnabled && hasTelecomAccess) navItems.push(buildTelecomNavGroup());
  const timeZonePreferences = await getUserTimeZonePreferences();

  return (
    <div className="crm-theme crm-theme--leadgen">
      <ScriptDockProvider agentName={agentDisplayName} reportAction={reportLeadgenScriptStateAction}>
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
        homeHref="/leadgen/agent"
        navItems={navItems}
        userLabel={agentDisplayName}
        signOutAction={signOutLeadgenAgentAction}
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
      <AgentActivityMonitor
        initialRow={(openShift as LeadgenAgentAttendanceRow | null)}
        pollAction={pollLeadgenAgentActivityAction}
        acknowledgeIdleAction={acknowledgeLeadgenIdleWarningAction}
      />
    </div>
  );
}
