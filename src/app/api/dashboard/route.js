import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { isClosedPipelineStatus, normalizePipelineStatus } from '@/lib/salesPipeline';
import { buildSalesAnalytics } from '@/lib/salesAnalytics';
import { fetchAllRows } from '@/lib/server/queryHelpers';

const asArray = (value) => (Array.isArray(value) ? value : []);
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
      fetchAllRows(() => client.from('leads').select('*').eq('account_id', accountId).order('created_at', { ascending: false })),
      fetchAllRows(() => client.from('clients').select('id,business_name,pricing,created_at').eq('account_id', accountId).order('created_at', { ascending: false })),
      fetchAllRows(() => client.from('lead_messages').select('id,lead_id,campaign_id,status,provider,recipient_email,subject,template_id,follow_up_number,created_at,updated_at,provider_accepted_at,provider_attempted_at,scheduled_for,parent_message_id,error,direction').eq('account_id', accountId).order('created_at', { ascending: false })),
      fetchAllRows(() => client.from('outreach_replies').select('id,lead_id,campaign_id,original_message_id,classification,disposition,requires_attention,received_at,sender_email,subject,body_preview').eq('account_id', accountId).order('received_at', { ascending: false })),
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
    const primaryMailbox = mailboxes.find((mailbox) => mailbox.is_primary) || (mailboxes.length === 1 ? mailboxes[0] : null);

    const periodDays = Math.min(Math.max(Number(new URL(request.url).searchParams.get('days')) || 30, 1), 365);
    const analytics = buildSalesAnalytics({ leads, messages, replies, campaigns, clients, now, periodDays });
    const dueFollowUpKeys = new Set([
      ...dueLeadFollowUps.map((lead) => lead.id),
      ...dueMessageFollowUps.map((message) => message.lead_id || message.id),
    ]);
    const metrics = {
      ...analytics.metrics,
      followUpsDue: dueFollowUpKeys.size,
    };

    const attention = [
      ...openReplies.slice(0, 5).map((reply) => ({
        type: 'reply',
        id: reply.id,
        title: `Reply needs review: ${reply.sender_email}`,
        detail: reply.subject || reply.body_preview || 'Classify and respond to this prospect reply.',
        href: '/inbox',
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
      analytics: {
        period: analytics.period,
        byIndustry: analytics.byIndustry,
        byCampaign: analytics.byCampaign,
        byTemplate: analytics.byTemplate,
        byFollowUpSequence: analytics.byFollowUpSequence,
      },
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
