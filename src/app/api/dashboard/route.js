import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { isClosedPipelineStatus, normalizePipelineStatus } from '@/lib/salesPipeline';

const asArray = (value) => (Array.isArray(value) ? value : []);
const number = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const dayStart = (date) => {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator', 'viewer'] });
  if (auth.response) return auth.response;
  const accountId = auth.membership.account_id;
  const client = auth.supabase;

  try {
    const [leadsResult, clientsResult, messagesResult, repliesResult, activitiesResult, campaignsResult, mailboxResult] = await Promise.all([
      client.from('leads').select('*').eq('account_id', accountId).order('created_at', { ascending: false }).limit(1000),
      client.from('clients').select('id,business_name,pricing,created_at').eq('account_id', accountId),
      client.from('lead_messages').select('id,lead_id,campaign_id,status,provider,recipient_email,subject,created_at,provider_accepted_at,provider_attempted_at,scheduled_for,parent_message_id,error,direction').eq('account_id', accountId).order('created_at', { ascending: false }).limit(1000),
      client.from('outreach_replies').select('id,lead_id,classification,disposition,requires_attention,received_at,sender_email,subject,body_preview').eq('account_id', accountId).order('received_at', { ascending: false }).limit(500),
      client.from('lead_activities').select('id,lead_id,activity_type,description,created_at').eq('account_id', accountId).order('created_at', { ascending: false }).limit(80),
      client.from('lead_campaigns').select('id,name,status,autopilot_enabled,daily_send_limit,created_at').eq('account_id', accountId),
      client.from('mailbox_connections').select('provider,email,status,is_primary,last_sync_at,last_error,access_token_expires_at').eq('account_id', accountId),
    ]);

    for (const result of [leadsResult, clientsResult, messagesResult, repliesResult, activitiesResult, campaignsResult]) {
      if (result.error) throw result.error;
    }

    const leads = asArray(leadsResult.data).map((lead) => ({ ...lead, pipeline_status: normalizePipelineStatus(lead.status) }));
    const clients = asArray(clientsResult.data);
    const messages = asArray(messagesResult.data);
    const replies = asArray(repliesResult.data);
    const activities = asArray(activitiesResult.data);
    const campaigns = asArray(campaignsResult.data);
    const mailboxes = mailboxResult.error ? [] : asArray(mailboxResult.data);

    const now = new Date();
    const today = dayStart(now);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const sentMessages = messages.filter((message) => message.direction !== 'inbound' && ['sent', 'provider_accepted'].includes(message.status));
    const openReplies = replies.filter((reply) => reply.requires_attention && reply.disposition === 'open');
    const openLeads = leads.filter((lead) => !isClosedPipelineStatus(lead.pipeline_status));
    const dueLeadFollowUps = openLeads.filter((lead) => {
      if (!lead.follow_up_date) return false;
      const due = dayStart(new Date(lead.follow_up_date));
      return !Number.isNaN(due.getTime()) && due <= today;
    });
    const dueMessageFollowUps = messages.filter((message) => message.parent_message_id
      && ['scheduled', 'approved'].includes(message.status)
      && message.scheduled_for
      && new Date(message.scheduled_for) <= now);
    const stuckSending = messages.filter((message) => message.status === 'sending'
      && message.provider_attempted_at
      && now - new Date(message.provider_attempted_at) > 15 * 60 * 1000);
    const failedMessages = messages.filter((message) => ['failed', 'delivery_uncertain'].includes(message.status));
    const wonLeads = leads.filter((lead) => lead.pipeline_status === 'won');
    const lostLeads = leads.filter((lead) => lead.pipeline_status === 'lost');
    const monthlyRecurringRevenue = clients.reduce((sum, clientRow) => sum + number(clientRow.pricing), 0);
    const pipelineValue = openLeads.reduce((sum, lead) => sum + number(lead.estimated_value || lead.monthly_recurring_revenue), 0);
    const positiveReplies = replies.filter((reply) => ['interested', 'requested_information', 'requested_walkthrough'].includes(reply.classification));
    const primaryMailbox = mailboxes.find((mailbox) => mailbox.is_primary) || (mailboxes.length === 1 ? mailboxes[0] : null);

    const metrics = {
      totalLeads: leads.length,
      newLeads: leads.filter((lead) => lead.pipeline_status === 'new').length,
      newLeads30Days: leads.filter((lead) => new Date(lead.created_at) >= thirtyDaysAgo).length,
      qualifiedLeads: leads.filter((lead) => lead.pipeline_status === 'qualified').length,
      emailsSent: sentMessages.length,
      emailsSent30Days: sentMessages.filter((message) => new Date(message.provider_accepted_at || message.created_at) >= thirtyDaysAgo).length,
      responsesReceived: replies.length,
      positiveResponses: positiveReplies.length,
      interestedProspects: leads.filter((lead) => lead.pipeline_status === 'interested').length,
      followUpsDue: dueLeadFollowUps.length + dueMessageFollowUps.length,
      walkthroughsScheduled: leads.filter((lead) => lead.pipeline_status === 'walkthrough_scheduled').length,
      proposalsSent: leads.filter((lead) => lead.pipeline_status === 'proposal_sent').length,
      contractsWon: wonLeads.length,
      contractsLost: lostLeads.length,
      monthlyRecurringRevenue,
      annualContractValue: monthlyRecurringRevenue * 12,
      estimatedPipelineValue: pipelineValue,
      responseRate: sentMessages.length ? replies.length / sentMessages.length : 0,
      positiveResponseRate: sentMessages.length ? positiveReplies.length / sentMessages.length : 0,
      conversionRate: leads.length ? wonLeads.length / leads.length : 0,
      deliveryFailures: messages.filter((message) => message.status === 'failed').length,
      uncertainDeliveries: messages.filter((message) => message.status === 'delivery_uncertain').length,
    };

    const attention = [
      ...openReplies.slice(0, 5).map((reply) => ({
        type: 'reply',
        id: reply.id,
        title: `Reply needs review: ${reply.sender_email}`,
        detail: reply.subject || reply.body_preview || 'Classify and respond to this prospect reply.',
        href: '/autopilot?tab=replies',
        severity: reply.classification === 'opt_out' ? 'high' : 'medium',
      })),
      ...dueLeadFollowUps.slice(0, 5).map((lead) => ({
        type: 'follow_up',
        id: lead.id,
        title: `Follow-up due: ${lead.business_name}`,
        detail: lead.follow_up_date ? `Due ${new Date(lead.follow_up_date).toLocaleDateString()}` : 'Follow-up due',
        href: `/pipeline?lead=${lead.id}`,
        severity: 'medium',
      })),
      ...stuckSending.slice(0, 3).map((message) => ({
        type: 'stuck_send',
        id: message.id,
        title: 'Sending attempt needs review',
        detail: `A message to ${message.recipient_email} has been claimed for more than 15 minutes and was not automatically retried.`,
        href: '/messages',
        severity: 'high',
      })),
      ...failedMessages.slice(0, 3).map((message) => ({
        type: 'failed_send',
        id: message.id,
        title: 'Delivery problem needs review',
        detail: `${message.recipient_email}: ${message.error || message.status}`,
        href: '/messages',
        severity: 'high',
      })),
    ].slice(0, 10);

    return NextResponse.json({
      generatedAt: now.toISOString(),
      metrics,
      emailHealth: {
        provider: primaryMailbox?.provider || null,
        email: primaryMailbox?.email || null,
        status: primaryMailbox?.status || 'disconnected',
        isPrimary: Boolean(primaryMailbox?.is_primary),
        lastSyncAt: primaryMailbox?.last_sync_at || null,
        mailboxCount: mailboxes.length,
        requiresProviderSelection: mailboxes.filter((mailbox) => mailbox.status === 'connected').length > 1 && !mailboxes.some((mailbox) => mailbox.is_primary),
      },
      attention,
      upcomingFollowUps: dueLeadFollowUps.slice(0, 8).map((lead) => ({
        id: lead.id,
        businessName: lead.business_name,
        status: lead.pipeline_status,
        dueDate: lead.follow_up_date,
        email: lead.email,
      })),
      recentReplies: replies.slice(0, 6),
      recentActivity: activities.slice(0, 10),
      campaigns: campaigns.slice(0, 5),
    });
  } catch (error) {
    console.error('Dashboard aggregation failed:', error.message);
    return NextResponse.json({ error: 'Could not load workspace dashboard data.', code: 'dashboard_unavailable' }, { status: 503 });
  }
}
