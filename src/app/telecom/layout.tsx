import { Suspense } from "react";
import type { Metadata } from "next";
import CrmShell from "@/components/crm-ui/CrmShell";
import NotificationBell from "@/components/NotificationBell";
import NotificationRefresher from "@/components/crm-ui/NotificationRefresher";
import AgentActivityMonitor from "@/components/agent-activity/AgentActivityMonitor";
import ProviderSwitcher from "@/components/telecom/ProviderSwitcher";
import { buildTelecomOnlyNav } from "@/components/telecom/telecom-nav";
import { requireTelecomUser } from "@/lib/telecom-auth";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import type { LeadgenNotificationRow } from "@/lib/leadgen-notifications";
import type { LeadgenAgentAttendanceRow } from "@/lib/leadgen-types";
import { getUserTimeZonePreferences, saveUserTimeZonePreferences, resetUserTimeZonePreferences } from "@/lib/user-time-zone-preferences";
import {
  signOutLeadgenAction,
  markNotificationReadAction as adminMarkRead,
  markAllNotificationsReadAction as adminMarkAll,
  clearAllNotificationsAction as adminClear,
} from "@/app/leadgen/admin/(dashboard)/actions";
import {
  signOutLeadgenAgentAction,
  markNotificationReadAction as agentMarkRead,
  markAllNotificationsReadAction as agentMarkAll,
  clearAllNotificationsAction as agentClear,
} from "@/app/leadgen/agent/(dashboard)/actions";
import { pollLeadgenAgentActivityAction, acknowledgeLeadgenIdleWarningAction } from "@/app/leadgen/agent/(dashboard)/leadgen-activity-actions";

export const metadata: Metadata = { title: "Business Telecom | Winsalot Corp." };

// Isolated telecom shell. Reuses the Lead Gen session, notifications,
// time-zone panel and (for agents) the attendance/idle monitor, so working in
// telecom never pauses attendance tracking. Loads nothing telecom-specific
// beyond the access check; pages fetch their own data.
export default async function TelecomLayout({ children }: { children: React.ReactNode }) {
  const { user, level } = await requireTelecomUser();
  const supabase = await createSupabaseServerClient();
  const isAgent = level === "agent";

  const [{ data: notifications }, { data: openShift }, timeZonePreferences] = await Promise.all([
    supabase.from("leadgen_notifications").select("*").order("created_at", { ascending: false }).limit(20),
    isAgent
      ? supabase.from("leadgen_agent_attendance").select("*").eq("agent_id", user.id).is("clock_out", null).order("clock_in", { ascending: false }).limit(1).maybeSingle()
      : Promise.resolve({ data: null }),
    getUserTimeZonePreferences(),
  ]);

  const backHref = isAgent ? "/leadgen/agent" : "/leadgen/admin";

  return (
    <div className="crm-theme crm-theme--leadgen">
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
        homeHref="/telecom"
        navItems={buildTelecomOnlyNav(backHref, !isAgent)}
        userLabel={user.full_name?.trim() || user.email}
        signOutAction={isAgent ? signOutLeadgenAgentAction : signOutLeadgenAction}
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
              markReadAction={isAgent ? agentMarkRead : adminMarkRead}
              markAllReadAction={isAgent ? agentMarkAll : adminMarkAll}
              clearAllAction={isAgent ? agentClear : adminClear}
            />
          </>
        }
      >
        <div className="mb-4 flex justify-end">
          <Suspense fallback={null}>
            <ProviderSwitcher />
          </Suspense>
        </div>
        {children}
      </CrmShell>
      {isAgent && (
        <AgentActivityMonitor
          initialRow={openShift as LeadgenAgentAttendanceRow | null}
          pollAction={pollLeadgenAgentActivityAction}
          acknowledgeIdleAction={acknowledgeLeadgenIdleWarningAction}
        />
      )}
    </div>
  );
}
