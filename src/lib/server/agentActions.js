import { PIPELINE_STAGES, normalizePipelineStatus } from '@/lib/salesPipeline';
import { generateMessage } from '@/services/messageGenerator';
import { getServiceSupabase } from '@/lib/server/microsoftGraph';
import { getSelectedMailboxConnection } from '@/lib/server/mailboxProviders';
import { getWorkspaceSenderIdentity, senderMessageOptions } from '@/lib/server/senderIdentity';
import { prepareDueFollowUps } from '@/lib/server/followUps';
import { sendApprovedMessage } from '@/lib/server/outreachSend';

const asArray = (value) => (Array.isArray(value) ? value : []);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const now = () => new Date().toISOString();
const limitValue = (value, fallback = 25, max = 100) => Math.min(Math.max(Number(value) || fallback, 1), max);

export class AgentActionError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AgentActionError';
    this.status = status;
    this.code = code;
  }
}

export const AGENT_ACTIONS = [
  { name: 'find_leads', description: 'Search Google Places for real businesses by industry and location. Returns public business data only.', permission: 'operator' },
  { name: 'list_leads', description: 'List workspace leads with optional status, industry and search filters.', permission: 'operator' },
  { name: 'save_leads', description: 'Save up to 50 verified lead records; database duplicate guards apply.', permission: 'operator' },
  { name: 'update_lead_status', description: 'Move a lead through the ten-stage sales pipeline and update follow-up/outcome details.', permission: 'operator' },
  { name: 'prepare_outreach', description: 'Generate human-reviewable outreach drafts for up to 25 existing leads. Does not send email.', permission: 'operator' },
  { name: 'approve_message', description: 'Approve an existing reviewed outbound draft.', permission: 'operator' },
  { name: 'send_message', description: 'Send one approved durable message. Requires admin role and confirmExternalCommunication=true.', permission: 'admin' },
  { name: 'check_responses', description: 'Retrieve synchronized prospect replies requiring review.', permission: 'operator' },
  { name: 'schedule_followups', description: 'Prepare due non-duplicate follow-up drafts.', permission: 'operator' },
  { name: 'pause_campaign', description: 'Pause an outreach campaign without deleting records.', permission: 'operator' },
  { name: 'resume_campaign', description: 'Resume a paused outreach campaign. Does not send messages.', permission: 'operator' },
  { name: 'get_sales_report', description: 'Return accurate lead, outreach, response, pipeline and revenue metrics.', permission: 'operator' },
];

export const agentActionNames = () => AGENT_ACTIONS.map((action) => action.name);

const requireUuid = (value, label) => {
  if (!UUID_RE.test(String(value || ''))) throw new AgentActionError(400, 'invalid_uuid', `${label} must be a valid UUID.`);
  return String(value);
};

const writeAudit = async ({ accountId, userId, action, inputSummary, outputSummary, error }) => {
  try {
    await getServiceSupabase().from('agent_audit_log').insert({
      account_id: accountId,
      user_id: userId,
      action,
      status: error ? 'failed' : 'success',
      input_summary: inputSummary || {},
      output_summary: outputSummary || {},
      error: error ? String(error.message || error).slice(0, 500) : null,
    });
  } catch {
    // Audit logging is important, but must not leak secrets or corrupt a completed action.
  }
};

const summarizeInput = (input = {}) => {
  const summary = {};
  for (const [key, value] of Object.entries(input || {})) {
    const sensitive = /token|secret|password|key/i.test(key);
    if (Array.isArray(value)) summary[key] = { count: value.length };
    else if (typeof value === 'string') summary[key] = sensitive ? '[redacted]' : value.slice(0, 160);
    else if (value && typeof value === 'object') summary[key] = '[object]';
    else summary[key] = value;
  }
  return summary;
};

async function findLeads({ input }) {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key || key === 'your_google_places_api_key') throw new AgentActionError(503, 'not_configured', 'GOOGLE_PLACES_API_KEY is not configured on the server.');
  const query = input.query ? String(input.query).trim().slice(0, 300) : `${String(input.industry || '').trim().slice(0, 120)} in ${String(input.location || '').trim().slice(0, 160)}`;
  if (!input.query && (!input.industry || !input.location)) throw new AgentActionError(400, 'missing_search', 'Provide query or both industry and location.');
  const params = new URLSearchParams({ query, key });
  if (input.pageToken) params.set('pagetoken', String(input.pageToken).slice(0, 500));
  const response = await fetch(`https://maps.googleapis.com/maps/api/place/textsearch/json?${params}`, { signal: AbortSignal.timeout(10000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !['OK', 'ZERO_RESULTS'].includes(payload.status)) {
    throw new AgentActionError(502, 'google_places_failed', payload.error_message || `Google Places returned ${payload.status || response.status}.`);
  }
  return {
    query,
    results: asArray(payload.results).slice(0, 20).map((place) => ({
      placeId: place.place_id,
      businessName: place.name,
      address: place.formatted_address || '',
      rating: place.rating || 0,
      reviewsCount: place.user_ratings_total || 0,
      types: place.types || [],
      businessStatus: place.business_status || '',
    })),
    nextPageToken: payload.next_page_token || null,
  };
}

async function listLeads({ auth, input }) {
  let query = auth.supabase
    .from('leads')
    .select('id,business_name,contact_name,email,phone,address,city,state,status,industry,category,lead_score,estimated_value,monthly_recurring_revenue,follow_up_date,next_action,created_at')
    .eq('account_id', auth.membership.account_id)
    .order('created_at', { ascending: false })
    .limit(limitValue(input.limit, 25, 100));
  if (input.status) query = query.eq('status', normalizePipelineStatus(input.status));
  if (input.industry) query = query.ilike('industry', `%${String(input.industry).slice(0, 80)}%`);
  if (input.search) {
    const term = String(input.search).slice(0, 100).replace(/[^\w\s@.+-]/g, '').trim();
    if (term) query = query.or(`business_name.ilike.%${term}%,email.ilike.%${term}%`);
  }
  const { data, error } = await query;
  if (error) throw new AgentActionError(503, 'lead_query_failed', 'Could not list workspace leads.');
  return { leads: data || [], count: data?.length || 0 };
}

async function saveLeads({ auth, input }) {
  const leads = asArray(input.leads).slice(0, 50);
  if (!leads.length) throw new AgentActionError(400, 'missing_leads', 'Provide one or more leads to save.');
  const rows = leads.map((lead, index) => {
    const businessName = String(lead.businessName || lead.business_name || '').trim().slice(0, 200);
    if (!businessName) throw new AgentActionError(400, 'invalid_lead', `Lead ${index + 1} is missing a business name.`);
    const email = String(lead.email || '').trim().toLowerCase().slice(0, 254);
    if (email && !EMAIL_RE.test(email)) throw new AgentActionError(400, 'invalid_email', `Lead ${businessName} has an invalid email address.`);
    return {
      account_id: auth.membership.account_id,
      business_name: businessName,
      contact_name: String(lead.contactName || lead.contact_name || '').slice(0, 160),
      email,
      phone: String(lead.phone || '').slice(0, 80),
      address: String(lead.address || '').slice(0, 300),
      city: String(lead.city || '').slice(0, 120),
      state: String(lead.state || '').slice(0, 80),
      zip: String(lead.zip || '').slice(0, 30),
      website: String(lead.website || '').slice(0, 300),
      category: String(lead.category || '').slice(0, 200),
      industry: String(lead.industry || '').slice(0, 120),
      rating: Number(lead.rating) || 0,
      reviews_count: Number(lead.reviewsCount || lead.reviews_count) || 0,
      lead_source: String(lead.source || lead.lead_source || 'agent').slice(0, 80),
      source: String(lead.source || lead.lead_source || 'agent').slice(0, 80),
      status: 'new',
      created_at: now(),
      updated_at: now(),
    };
  });
  const { data, error } = await auth.supabase.from('leads').insert(rows).select('id,business_name,email,status');
  if (error) {
    const duplicate = error.code === '23505' || /already exists/i.test(error.message || '');
    throw new AgentActionError(duplicate ? 409 : 503, duplicate ? 'duplicate_lead' : 'lead_save_failed', duplicate ? 'One or more leads duplicate an existing workspace lead.' : 'Could not save leads.');
  }
  return { saved: data?.length || 0, leads: data || [] };
}

async function updateLeadStatus({ auth, input }) {
  const leadId = requireUuid(input.leadId, 'leadId');
  const status = normalizePipelineStatus(input.status);
  if (!PIPELINE_STAGES.some((stage) => stage.id === status)) throw new AgentActionError(400, 'invalid_status', 'Unsupported pipeline status.');
  const patch = { status, updated_at: now() };
  if (input.nextAction !== undefined) patch.next_action = String(input.nextAction || '').slice(0, 300);
  if (input.followUpDate !== undefined) patch.follow_up_date = String(input.followUpDate || '').slice(0, 40) || null;
  if (input.wonReason !== undefined) patch.won_reason = String(input.wonReason || '').slice(0, 500);
  if (input.lostReason !== undefined) patch.lost_reason = String(input.lostReason || '').slice(0, 500);
  if (input.monthlyRecurringRevenue !== undefined) patch.monthly_recurring_revenue = Math.max(Number(input.monthlyRecurringRevenue) || 0, 0);
  if (input.proposalValue !== undefined) patch.proposal_value = Math.max(Number(input.proposalValue) || 0, 0);
  const { data, error } = await auth.supabase
    .from('leads')
    .update(patch)
    .eq('account_id', auth.membership.account_id)
    .eq('id', leadId)
    .select('id,business_name,status,won_reason,lost_reason,next_action,follow_up_date')
    .single();
  if (error) throw new AgentActionError(503, 'lead_update_failed', 'Could not update the lead status.');
  return { lead: data };
}

async function prepareOutreach({ auth, input }) {
  const accountId = auth.membership.account_id;
  const leadIds = asArray(input.leadIds).slice(0, 25).map((id) => requireUuid(id, 'leadIds[]'));
  if (!leadIds.length) throw new AgentActionError(400, 'missing_leads', 'Provide up to 25 lead IDs.');
  const mailbox = await getSelectedMailboxConnection(accountId).catch((error) => {
    throw new AgentActionError(409, error.code || 'mailbox_unavailable', error.message || 'The selected mailbox is unavailable.');
  });
  if (!mailbox?.email) throw new AgentActionError(409, 'mailbox_disconnected', 'Connect and choose a mailbox before preparing outreach.');
  const senderIdentity = await getWorkspaceSenderIdentity(accountId).catch(() => null);
  const outreachIdentity = senderMessageOptions(senderIdentity || {}, {
    postalAddress: senderIdentity?.mailing_address || process.env.MCS_POSTAL_ADDRESS || '',
  });
  const { data: leads, error: leadError } = await auth.supabase
    .from('leads')
    .select('*')
    .eq('account_id', accountId)
    .in('id', leadIds);
  if (leadError) throw new AgentActionError(503, 'lead_query_failed', 'Could not load the requested leads.');
  const results = [];
  for (const lead of leads || []) {
    if (!lead.email || !EMAIL_RE.test(lead.email)) {
      results.push({ leadId: lead.id, status: 'skipped', reason: 'missing_valid_email' });
      continue;
    }
    const { data: existing } = await auth.supabase
      .from('lead_messages')
      .select('id,status')
      .eq('account_id', accountId)
      .eq('lead_id', lead.id)
      .eq('direction', 'outbound')
      .in('status', ['draft', 'approved', 'scheduled', 'queued', 'sending'])
      .is('parent_message_id', null)
      .limit(1)
      .maybeSingle();
    if (existing) {
      results.push({ leadId: lead.id, status: 'skipped', reason: 'active_outreach_exists', messageId: existing.id });
      continue;
    }
    const generated = generateMessage(lead, {
      ...outreachIdentity,
      messageType: input.messageType || 'initial',
      senderCity: lead.city || lead.state || 'Sioux Falls',
    });
    const { data: draft, error: insertError } = await auth.supabase
      .from('lead_messages')
      .insert({
        account_id: accountId,
        lead_id: lead.id,
        campaign_id: input.campaignId ? requireUuid(input.campaignId, 'campaignId') : null,
        subject: generated.subject,
        body: generated.body,
        template_id: String(input.templateId || 'agent_mcs_initial').slice(0, 120),
        status: 'draft',
        recipient_email: lead.email,
        sender_email: mailbox.email,
        direction: 'outbound',
        provider: 'manual',
        requires_approval: true,
        created_by: auth.user.id,
      })
      .select('id,lead_id,recipient_email,subject,status')
      .single();
    results.push(insertError
      ? { leadId: lead.id, status: 'failed', reason: 'draft_insert_failed' }
      : { leadId: lead.id, status: 'draft_ready', messageId: draft.id, recipient: draft.recipient_email, subject: draft.subject });
  }
  return { prepared: results.filter((item) => item.status === 'draft_ready').length, results };
}

async function approveMessage({ auth, input }) {
  const messageId = requireUuid(input.messageId, 'messageId');
  const { data, error } = await auth.supabase
    .from('lead_messages')
    .update({ status: 'approved', approved_at: now(), approved_by: auth.user.id, updated_at: now() })
    .eq('account_id', auth.membership.account_id)
    .eq('id', messageId)
    .eq('status', 'draft')
    .eq('direction', 'outbound')
    .select('id,status,recipient_email,subject,approved_at')
    .single();
  if (error) throw new AgentActionError(409, 'approval_failed', 'Only an unsent outbound draft in the current workspace can be approved.');
  return { message: data };
}

async function sendMessage({ auth, input }) {
  if (auth.membership.role !== 'admin') throw new AgentActionError(403, 'forbidden', 'Only workspace admins may authorize external sending through the agent API.');
  if (input.confirmExternalCommunication !== true) {
    throw new AgentActionError(400, 'confirmation_required', 'Set confirmExternalCommunication=true after reviewing the exact recipient and content.');
  }
  const result = await sendApprovedMessage({
    accountId: auth.membership.account_id,
    userId: auth.user.id,
    messageRecordId: requireUuid(input.messageId, 'messageId'),
  });
  return { delivery: result };
}

async function checkResponses({ auth, input }) {
  let query = auth.supabase
    .from('outreach_replies')
    .select('id,lead_id,campaign_id,sender_email,subject,body_preview,classification,disposition,requires_attention,received_at,provider')
    .eq('account_id', auth.membership.account_id)
    .order('received_at', { ascending: false })
    .limit(limitValue(input.limit, 25, 100));
  if (input.openOnly !== false) query = query.eq('disposition', 'open');
  const { data, error } = await query;
  if (error) throw new AgentActionError(503, 'reply_query_failed', 'Could not load synchronized prospect replies.');
  return { replies: data || [], count: data?.length || 0 };
}

async function setCampaignPaused({ auth, input, paused }) {
  let query = auth.supabase
    .from('lead_campaigns')
    .update({ status: paused ? 'paused' : 'active', autopilot_enabled: !paused, updated_at: now() })
    .eq('account_id', auth.membership.account_id);
  if (input.campaignId) query = query.eq('id', requireUuid(input.campaignId, 'campaignId'));
  else query = query.eq('name', 'MCS Autopilot — Sioux Falls');
  const { data, error } = await query.select('id,name,status,autopilot_enabled').maybeSingle();
  if (error || !data) throw new AgentActionError(404, 'campaign_not_found', 'The requested campaign was not found.');
  return { campaign: data };
}

async function getSalesReport({ auth, input }) {
  const days = Math.min(Math.max(Number(input.days) || 30, 1), 365);
  const sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const [leadsResult, messagesResult, repliesResult, clientsResult] = await Promise.all([
    auth.supabase.from('leads').select('id,status,created_at,estimated_value,monthly_recurring_revenue,proposal_value,industry').eq('account_id', auth.membership.account_id),
    auth.supabase.from('lead_messages').select('id,status,provider_accepted_at,created_at,recipient_email,template_id,follow_up_number').eq('account_id', auth.membership.account_id),
    auth.supabase.from('outreach_replies').select('id,classification,received_at').eq('account_id', auth.membership.account_id),
    auth.supabase.from('clients').select('id,pricing,created_at').eq('account_id', auth.membership.account_id),
  ]);
  for (const result of [leadsResult, messagesResult, repliesResult, clientsResult]) {
    if (result.error) throw new AgentActionError(503, 'report_failed', 'Could not calculate the sales report.');
  }
  const leads = asArray(leadsResult.data);
  const messages = asArray(messagesResult.data);
  const replies = asArray(repliesResult.data);
  const clients = asArray(clientsResult.data);
  const sent = messages.filter((message) => ['sent', 'provider_accepted'].includes(message.status));
  const sentInPeriod = sent.filter((message) => new Date(message.provider_accepted_at || message.created_at).getTime() >= sinceMs);
  const repliesInPeriod = replies.filter((reply) => new Date(reply.received_at).getTime() >= sinceMs);
  const won = leads.filter((lead) => normalizePipelineStatus(lead.status) === 'won');
  const lost = leads.filter((lead) => normalizePipelineStatus(lead.status) === 'lost');
  const mrr = clients.reduce((sum, client) => sum + (Number(client.pricing) || 0), 0);
  const byTemplate = {};
  for (const message of sent) {
    const key = message.template_id || 'custom';
    byTemplate[key] = byTemplate[key] || { sent: 0, followUps: 0 };
    byTemplate[key].sent += 1;
    if (message.follow_up_number) byTemplate[key].followUps += 1;
  }
  const byStatus = {};
  for (const lead of leads) {
    const status = normalizePipelineStatus(lead.status);
    byStatus[status] = (byStatus[status] || 0) + 1;
  }
  return {
    periodDays: days,
    leads: { total: leads.length, discoveredInPeriod: leads.filter((lead) => new Date(lead.created_at).getTime() >= sinceMs).length, byStatus },
    outreach: { sentTotal: sent.length, sentInPeriod: sentInPeriod.length, failed: messages.filter((message) => message.status === 'failed').length, byTemplate },
    responses: { total: replies.length, inPeriod: repliesInPeriod.length, positive: replies.filter((reply) => ['interested', 'requested_information', 'requested_walkthrough'].includes(reply.classification)).length, responseRate: sent.length ? replies.length / sent.length : 0 },
    pipeline: { won: won.length, lost: lost.length, conversionRate: leads.length ? won.length / leads.length : 0, estimatedOpenValue: leads.filter((lead) => !['won', 'lost'].includes(normalizePipelineStatus(lead.status))).reduce((sum, lead) => sum + (Number(lead.estimated_value) || Number(lead.proposal_value) || 0), 0) },
    revenue: { monthlyRecurringRevenue: mrr, annualContractValue: mrr * 12, clients: clients.length },
  };
}

export async function executeAgentAction({ auth, action, input = {} }) {
  const name = String(action || '').trim();
  const definition = AGENT_ACTIONS.find((item) => item.name === name);
  if (!definition) throw new AgentActionError(404, 'unknown_action', `Unknown agent action. Available actions: ${agentActionNames().join(', ')}.`);
  if (definition.permission === 'admin' && auth.membership.role !== 'admin') {
    throw new AgentActionError(403, 'forbidden', 'This action requires the workspace admin role.');
  }
  const inputSummary = summarizeInput(input);
  try {
    let output;
    if (name === 'find_leads') output = await findLeads({ input });
    else if (name === 'list_leads') output = await listLeads({ auth, input });
    else if (name === 'save_leads') output = await saveLeads({ auth, input });
    else if (name === 'update_lead_status') output = await updateLeadStatus({ auth, input });
    else if (name === 'prepare_outreach') output = await prepareOutreach({ auth, input });
    else if (name === 'approve_message') output = await approveMessage({ auth, input });
    else if (name === 'send_message') output = await sendMessage({ auth, input });
    else if (name === 'check_responses') output = await checkResponses({ auth, input });
    else if (name === 'schedule_followups') output = await prepareDueFollowUps({ accountId: auth.membership.account_id, userId: auth.user.id, limit: input.limit });
    else if (name === 'pause_campaign') output = await setCampaignPaused({ auth, input, paused: true });
    else if (name === 'resume_campaign') output = await setCampaignPaused({ auth, input, paused: false });
    else if (name === 'get_sales_report') output = await getSalesReport({ auth, input });
    await writeAudit({
      accountId: auth.membership.account_id,
      userId: auth.user.id,
      action: name,
      inputSummary,
      outputSummary: { ok: true, keys: Object.keys(output || {}).slice(0, 12) },
    });
    return output;
  } catch (error) {
    await writeAudit({ accountId: auth.membership.account_id, userId: auth.user.id, action: name, inputSummary, error });
    throw error;
  }
}
