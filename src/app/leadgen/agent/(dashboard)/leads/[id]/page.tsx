import Link from "next/link";
import { requireLeadgenAgent } from "@/lib/leadgen-auth";
import { loadLeadgenAgentLeadDetail } from "@/lib/leadgen-agent-lead-detail-data";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import LeadDetailClient, { type LeadDetailActions } from "@/components/leadgen/LeadDetailClient";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { fetchClientServices } from "@/lib/leadgen-client-services-data";
import { prepareProposalRequestAction } from "./proposal-actions";
import QualificationPanel from "@/components/leadgen/QualificationPanel";
import PrepareQuoteButton from "@/components/telecom/PrepareQuoteButton";
import { loadQualificationPanelData } from "@/lib/leadgen-appointment-qc";
import { bookAppointmentAction } from "../../appointments/actions";
import {
  completeFollowUpAction,
  recordCallOutcomeAction,
  scheduleFollowUpAction,
  sendConsultationEmailAction,
  sendConsultationFollowUpAction,
  sendConsultationInvitationAction,
  sendMantraCollabIntroEmailAction,
  sendWeb6SolutionsIntroEmailAction,
  sendTeknokraftIntroEmailAction,
  sendHidebrandtIntroEmailAction,
  updateLeadAction,
} from "./actions";

const actions: LeadDetailActions = {
  updateLead: updateLeadAction,
  recordCallOutcome: recordCallOutcomeAction,
  scheduleFollowUp: scheduleFollowUpAction,
  completeFollowUp: completeFollowUpAction,
  bookAppointment: bookAppointmentAction,
  sendConsultationEmail: sendConsultationEmailAction,
  sendConsultationInvitation: sendConsultationInvitationAction,
  sendConsultationFollowUp: sendConsultationFollowUpAction,
  sendMantraCollabIntro: sendMantraCollabIntroEmailAction,
  sendWeb6SolutionsIntro: sendWeb6SolutionsIntroEmailAction,
  sendTeknokraftIntro: sendTeknokraftIntroEmailAction,
  sendHidebrandtIntro: sendHidebrandtIntroEmailAction,
  prepareProposal: prepareProposalRequestAction,
  // No resendEmail / assignAgent - agents can't resend a failed prospect
  // email (admin-only per the brief) or reassign a lead. Likewise no
  // resendAppointmentNotification / sendAppointmentReminder - those manual
  // sends are admin-only (see LeadDetailActions above).
};

export default async function LeadgenAgentLeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const agent = await requireLeadgenAgent();
  const { id } = await params;

  const detail = await loadLeadgenAgentLeadDetail(id);

  if (!detail) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-2xl border border-slate-200 bg-[var(--crm-surface)] p-8 text-center">
        <h1 className="text-lg font-bold text-slate-900">Business record not found</h1>
        <p className="mt-2 text-sm text-slate-500">This lead may have been deleted, reassigned, or the link may be incorrect.</p>
        <Link
          href="/leadgen/agent/leads"
          className="mt-5 inline-block rounded-full bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-sky-700"
        >
          ← Back to Leads
        </Link>
      </div>
    );
  }

  let callListSegmentName: string | null = null;
  if (detail.lead.call_list_segment_id) {
    const { data: segment } = await getSupabaseAdmin()
      .from("call_list_segments")
      .select("name")
      .eq("id", detail.lead.call_list_segment_id)
      .maybeSingle();
    callListSegmentName = segment?.name ?? null;
  }

  // Read-only client Products, Services & Pricing through the agent's own
  // session (RLS: active entries of assigned clients only).
  const sessionClient = await createSupabaseServerClient();
  const clientServices = await fetchClientServices(sessionClient, detail.client!.id, { activeOnly: true });
  // Appointment Quality Control card - only for clients that require qualification.
  const qualificationPanel = await loadQualificationPanelData(sessionClient, { id: detail.lead.id, client_id: detail.client!.id, website: detail.lead.website ?? null });

  return (
    <>
      {/* Attribution follows the lead's own client/campaign, which was set from
          its call list when it was promoted - shown, never chosen, here. */}
      <div className="mb-3 flex flex-wrap items-center gap-x-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-[12.5px] text-sky-900">
        <span className="font-semibold">Calling for: {detail.client!.name}</span>
        {detail.campaign && <span className="text-sky-700">Campaign: {detail.campaign.name}</span>}
      </div>
      <PrepareQuoteButton leadId={detail.lead.id} campaignId={detail.lead.campaign_id} />
      {qualificationPanel && (
        <QualificationPanel
          leadId={detail.lead.id}
          clientName={detail.client!.name}
          approvedServices={qualificationPanel.settings.approved_services}
          initial={qualificationPanel.qualification}
          preliminaryCategory={qualificationPanel.preliminaryCategory}
          appointments={qualificationPanel.appointments}
          agentName={agent.full_name || agent.email}
          booking={{
            lead: detail.lead,
            client: detail.client!,
            campaign: detail.campaign,
            agents: [],
            currentUserId: agent.id,
            isAdmin: false,
            bookAppointment: actions.bookAppointment,
            recordCallOutcome: actions.recordCallOutcome,
            scheduleFollowUp: actions.scheduleFollowUp,
          }}
        />
      )}
    <LeadDetailClient
      lead={detail.lead}
      client={detail.client!}
      campaign={detail.campaign}
      agents={[]}
      callListSegmentName={callListSegmentName}
      assignedAgentName={agent.full_name}
      currentUserName={agent.full_name || agent.email}
      currentUserId={agent.id}
      activities={detail.activities}
      followUps={detail.followUps}
      appointments={detail.appointments}
      automaticReminderStatusByAppointmentId={detail.automaticReminderStatusByAppointmentId}
      smsReminderStatusByAppointmentId={detail.smsReminderStatusByAppointmentId}
      emails={detail.emails}
      consultationTemplate={detail.consultationTemplate}
      consultationInvitationTemplate={detail.consultationInvitationTemplate}
      consultationFollowUpTemplate={detail.consultationFollowUpTemplate}
      mantraCollabTemplate={detail.mantraCollabTemplate}
      followUpTemplates={detail.followUpTemplates}
      bookingLink={detail.bookingLink}
      servicesInfoLink={detail.servicesInfoLink}
      bouncedEmails={detail.bouncedEmails}
      isAdmin={false}
      actions={actions}
      listPath="/leadgen/agent/leads"
      dncSuppression={detail.dncSuppression}
      clientServices={clientServices}
      proposal={detail.proposal}
        proposalDraft={detail.proposalDraft}
    />
    </>
  );
}
