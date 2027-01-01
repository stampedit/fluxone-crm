import { isClosedPipelineStatus, normalizePipelineStatus } from '@/lib/salesPipeline';

const asArray = (value) => (Array.isArray(value) ? value : []);
const number = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const timestamp = (value) => {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
};
const uniqueRows = (rows) => {
  const seen = new Set();
  return asArray(rows).filter((row) => {
    const key = row?.id || JSON.stringify(row);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
const positiveClassification = (classification) => ['interested', 'requested_information', 'requested_walkthrough'].includes(classification);
const contactKeyForMessage = (message) => message.lead_id || String(message.recipient_email || '').toLowerCase() || message.id;
const contactKeyForReply = (reply) => reply.lead_id || String(reply.sender_email || '').toLowerCase() || reply.id;
const firstPositive = (...values) => values.map(number).find((value) => value > 0) || 0;
const rate = (numerator, denominator) => denominator ? numerator / denominator : 0;
const canonicalIndustry = (value) => String(value || 'Unclassified').trim().replace(/\s+/g, ' ').toLowerCase() || 'Unclassified';

const createBucket = () => ({
  leadIds: new Set(),
  sent: 0,
  failed: 0,
  uncertain: 0,
  followUpsSent: 0,
  replyCount: 0,
  repliedMessageIds: new Set(),
  positiveMessageIds: new Set(),
  wonLeadIds: new Set(),
  lostLeadIds: new Set(),
  wonMrr: 0,
  pipelineValue: 0,
  pipelineMrr: 0,
});

const finalizeBucket = (bucket, extra = {}) => ({
  ...extra,
  leads: bucket.leadIds.size,
  sent: bucket.sent,
  failed: bucket.failed,
  uncertain: bucket.uncertain,
  followUpsSent: bucket.followUpsSent,
  replies: bucket.replyCount,
  conversationsWithReplies: bucket.repliedMessageIds.size,
  positiveConversations: bucket.positiveMessageIds.size,
  won: bucket.wonLeadIds.size,
  lost: bucket.lostLeadIds.size,
  wonMrr: bucket.wonMrr,
  wonAnnualContractValue: bucket.wonMrr * 12,
  pipelineValue: bucket.pipelineValue,
  pipelineMrr: bucket.pipelineMrr,
  responseRate: rate(bucket.repliedMessageIds.size, bucket.sent),
  positiveResponseRate: rate(bucket.positiveMessageIds.size, bucket.sent),
  closeRate: rate(bucket.wonLeadIds.size, bucket.wonLeadIds.size + bucket.lostLeadIds.size),
});

const addMessageToBucket = (bucket, message) => {
  if (['sent', 'provider_accepted'].includes(message.status)) {
    bucket.sent += 1;
    if (Number(message.follow_up_number || 0) > 0) bucket.followUpsSent += 1;
  }
  if (message.status === 'failed') bucket.failed += 1;
  if (message.status === 'delivery_uncertain') bucket.uncertain += 1;
};

const addReplyToBucket = (bucket, reply) => {
  bucket.replyCount += 1;
  if (reply.original_message_id) bucket.repliedMessageIds.add(reply.original_message_id);
  if (positiveClassification(reply.classification) && reply.original_message_id) bucket.positiveMessageIds.add(reply.original_message_id);
};

const addLeadCommercials = (bucket, lead) => {
  if (!lead?.id || bucket.leadIds.has(lead.id)) return;
  bucket.leadIds.add(lead.id);
  const status = normalizePipelineStatus(lead.status);
  if (status === 'won') {
    bucket.wonLeadIds.add(lead.id);
    bucket.wonMrr += number(lead.monthly_recurring_revenue);
  }
  if (status === 'lost') bucket.lostLeadIds.add(lead.id);
  if (!isClosedPipelineStatus(status)) {
    bucket.pipelineValue += firstPositive(lead.proposal_value, lead.estimated_value, number(lead.monthly_recurring_revenue) * 12);
    bucket.pipelineMrr += number(lead.monthly_recurring_revenue);
  }
};

export function buildSalesAnalytics({ leads = [], messages = [], replies = [], campaigns = [], clients = [], now = new Date(), periodDays = 30 } = {}) {
  const period = Math.min(Math.max(Number(periodDays) || 30, 1), 365);
  const nowTime = timestamp(now) || Date.now();
  const periodStart = nowTime - period * 24 * 60 * 60 * 1000;
  const inPeriod = (value) => timestamp(value) >= periodStart && timestamp(value) <= nowTime;

  const normalizedLeads = uniqueRows(leads).map((lead) => ({ ...lead, pipeline_status: normalizePipelineStatus(lead.status) }));
  const outboundMessages = uniqueRows(messages).filter((message) => message.direction !== 'inbound');
  const sentMessages = outboundMessages.filter((message) => ['sent', 'provider_accepted'].includes(message.status));
  const attemptedMessages = outboundMessages.filter((message) => ['sent', 'provider_accepted', 'failed', 'delivery_uncertain'].includes(message.status));
  const messageById = new Map(outboundMessages.map((message) => [message.id, message]));
  const normalizedReplies = uniqueRows(replies).map((reply) => ({
    ...reply,
    lead_id: reply.lead_id || messageById.get(reply.original_message_id)?.lead_id || null,
  }));
  const leadById = new Map(normalizedLeads.map((lead) => [lead.id, lead]));
  const campaignById = new Map(asArray(campaigns).map((campaign) => [campaign.id, campaign]));

  const wonLeads = normalizedLeads.filter((lead) => lead.pipeline_status === 'won');
  const lostLeads = normalizedLeads.filter((lead) => lead.pipeline_status === 'lost');
  const openLeads = normalizedLeads.filter((lead) => !isClosedPipelineStatus(lead.pipeline_status));
  const sentInPeriod = sentMessages.filter((message) => inPeriod(message.provider_accepted_at || message.sent_at || message.created_at));
  const repliesInPeriod = normalizedReplies.filter((reply) => inPeriod(reply.received_at));
  const positiveReplies = normalizedReplies.filter((reply) => positiveClassification(reply.classification));
  const positiveRepliesInPeriod = repliesInPeriod.filter((reply) => positiveClassification(reply.classification));
  const attemptedContactKeys = new Set(attemptedMessages.map(contactKeyForMessage));
  const contactedKeys = new Set(sentMessages.map(contactKeyForMessage));
  const repliedContactKeys = new Set(normalizedReplies.map(contactKeyForReply));
  const positiveContactKeys = new Set(positiveReplies.map(contactKeyForReply));
  const attemptedInPeriod = attemptedMessages.filter((message) => inPeriod(message.provider_accepted_at || message.provider_attempted_at || message.sent_at || message.created_at));
  const attemptedInPeriodKeys = new Set(attemptedInPeriod.map(contactKeyForMessage));
  const contactedInPeriodKeys = new Set(sentInPeriod.map(contactKeyForMessage));
  const repliedInPeriodKeys = new Set(repliesInPeriod.map(contactKeyForReply));
  const positiveInPeriodKeys = new Set(positiveRepliesInPeriod.map(contactKeyForReply));
  const failedMessages = outboundMessages.filter((message) => message.status === 'failed');
  const uncertainMessages = outboundMessages.filter((message) => message.status === 'delivery_uncertain');
  const failedInPeriod = failedMessages.filter((message) => inPeriod(message.provider_attempted_at || message.updated_at || message.created_at));

  const estimatedPipelineValue = openLeads.reduce((sum, lead) => sum + firstPositive(lead.proposal_value, lead.estimated_value, number(lead.monthly_recurring_revenue) * 12), 0);
  const pipelineMrr = openLeads.reduce((sum, lead) => sum + number(lead.monthly_recurring_revenue), 0);
  const wonMrr = wonLeads.reduce((sum, lead) => sum + number(lead.monthly_recurring_revenue), 0);
  const wonInPeriod = normalizedLeads.filter((lead) => lead.pipeline_status === 'won' && inPeriod(lead.won_at || lead.updated_at));
  const lostInPeriod = normalizedLeads.filter((lead) => lead.pipeline_status === 'lost' && inPeriod(lead.lost_at || lead.updated_at));
  const wonMrrInPeriod = wonInPeriod.reduce((sum, lead) => sum + number(lead.monthly_recurring_revenue), 0);

  const metrics = {
    totalLeads: normalizedLeads.length,
    newLeads: normalizedLeads.filter((lead) => lead.pipeline_status === 'new').length,
    newLeads30Days: normalizedLeads.filter((lead) => timestamp(lead.created_at) >= nowTime - 30 * 24 * 60 * 60 * 1000).length,
    qualifiedLeads: normalizedLeads.filter((lead) => lead.pipeline_status === 'qualified').length,
    contactsAttempted: attemptedContactKeys.size,
    emailsSent: sentMessages.length,
    emailsSent30Days: sentMessages.filter((message) => timestamp(message.provider_accepted_at || message.sent_at || message.created_at) >= nowTime - 30 * 24 * 60 * 60 * 1000).length,
    deliveryFailures: failedMessages.length,
    uncertainDeliveries: uncertainMessages.length,
    responsesReceived: normalizedReplies.length,
    conversationsWithReplies: repliedContactKeys.size,
    positiveResponses: positiveReplies.length,
    positiveConversations: positiveContactKeys.size,
    interestedProspects: normalizedLeads.filter((lead) => lead.pipeline_status === 'interested').length,
    walkthroughsScheduled: normalizedLeads.filter((lead) => lead.pipeline_status === 'walkthrough_scheduled').length,
    proposalsSent: normalizedLeads.filter((lead) => lead.pipeline_status === 'proposal_sent').length,
    contractsWon: wonLeads.length,
    contractsLost: lostLeads.length,
    monthlyRecurringRevenue: wonMrr,
    annualContractValue: wonMrr * 12,
    clientBillingMrr: uniqueRows(clients).reduce((sum, client) => sum + number(client.pricing), 0),
    estimatedPipelineValue,
    pipelineMrr,
    responseRate: rate(repliedContactKeys.size, contactedKeys.size),
    positiveResponseRate: rate(positiveContactKeys.size, contactedKeys.size),
    conversionRate: rate(wonLeads.length, normalizedLeads.length),
    closeRate: rate(wonLeads.length, wonLeads.length + lostLeads.length),
  };

  const periodMetrics = {
    days: period,
    startsAt: new Date(periodStart).toISOString(),
    endsAt: new Date(nowTime).toISOString(),
    leadsDiscovered: normalizedLeads.filter((lead) => inPeriod(lead.created_at)).length,
    leadsQualified: normalizedLeads.filter((lead) => inPeriod(lead.qualified_at)).length,
    contactsAttempted: attemptedInPeriodKeys.size,
    emailsSent: sentInPeriod.length,
    deliveryFailures: failedInPeriod.length,
    replies: repliesInPeriod.length,
    conversationsWithReplies: repliedInPeriodKeys.size,
    positiveResponses: positiveRepliesInPeriod.length,
    positiveConversations: positiveInPeriodKeys.size,
    walkthroughsBooked: normalizedLeads.filter((lead) => inPeriod(lead.walkthrough_at)).length,
    proposalsSubmitted: normalizedLeads.filter((lead) => inPeriod(lead.proposal_sent_at)).length,
    contractsWon: wonInPeriod.length,
    contractsLost: lostInPeriod.length,
    wonMrr: wonMrrInPeriod,
    wonAnnualContractValue: wonMrrInPeriod * 12,
    responseRate: rate(repliedInPeriodKeys.size, contactedInPeriodKeys.size),
    positiveResponseRate: rate(positiveInPeriodKeys.size, contactedInPeriodKeys.size),
  };

  periodMetrics.closeRate = rate(wonInPeriod.length, wonInPeriod.length + lostInPeriod.length);

  const industryBuckets = new Map();
  for (const lead of normalizedLeads) {
    const key = canonicalIndustry(lead.industry || lead.category);
    if (!industryBuckets.has(key)) industryBuckets.set(key, createBucket());
    addLeadCommercials(industryBuckets.get(key), lead);
  }

  const firstMessageByLead = new Map();
  for (const message of [...sentMessages].sort((a, b) => timestamp(a.provider_accepted_at || a.created_at) - timestamp(b.provider_accepted_at || b.created_at))) {
    if (message.lead_id && !firstMessageByLead.has(message.lead_id)) firstMessageByLead.set(message.lead_id, message);
  }
  const campaignBuckets = new Map();
  for (const lead of normalizedLeads) {
    const attribution = firstMessageByLead.get(lead.id);
    if (!attribution) continue;
    const key = attribution.campaign_id || 'unattributed';
    if (!campaignBuckets.has(key)) campaignBuckets.set(key, createBucket());
    addLeadCommercials(campaignBuckets.get(key), lead);
  }

  const templateBuckets = new Map();
  const followUpBuckets = new Map();
  for (const message of attemptedMessages) {
    const lead = leadById.get(message.lead_id);
    const industry = canonicalIndustry(lead?.industry || lead?.category);
    if (!industryBuckets.has(industry)) industryBuckets.set(industry, createBucket());
    addMessageToBucket(industryBuckets.get(industry), message);

    const campaignKey = message.campaign_id || 'unattributed';
    if (!campaignBuckets.has(campaignKey)) campaignBuckets.set(campaignKey, createBucket());
    addMessageToBucket(campaignBuckets.get(campaignKey), message);

    const templateKey = message.template_id || 'custom';
    if (!templateBuckets.has(templateKey)) templateBuckets.set(templateKey, createBucket());
    addMessageToBucket(templateBuckets.get(templateKey), message);

    const followUpKey = String(Math.min(Math.max(Number(message.follow_up_number || 0), 0), 5));
    if (!followUpBuckets.has(followUpKey)) followUpBuckets.set(followUpKey, createBucket());
    addMessageToBucket(followUpBuckets.get(followUpKey), message);
  }

  for (const reply of normalizedReplies) {
    const message = messageById.get(reply.original_message_id);
    const lead = leadById.get(reply.lead_id || message?.lead_id);
    const industry = canonicalIndustry(lead?.industry || lead?.category);
    if (!industryBuckets.has(industry)) industryBuckets.set(industry, createBucket());
    addReplyToBucket(industryBuckets.get(industry), reply);

    const campaignKey = message?.campaign_id || reply.campaign_id || firstMessageByLead.get(reply.lead_id)?.campaign_id || 'unattributed';
    if (!campaignBuckets.has(campaignKey)) campaignBuckets.set(campaignKey, createBucket());
    addReplyToBucket(campaignBuckets.get(campaignKey), reply);

    const templateKey = message?.template_id || 'unattributed';
    if (!templateBuckets.has(templateKey)) templateBuckets.set(templateKey, createBucket());
    addReplyToBucket(templateBuckets.get(templateKey), reply);

    const followUpKey = String(Math.min(Math.max(Number(message?.follow_up_number || 0), 0), 5));
    if (!followUpBuckets.has(followUpKey)) followUpBuckets.set(followUpKey, createBucket());
    addReplyToBucket(followUpBuckets.get(followUpKey), reply);
  }

  const byIndustry = [...industryBuckets.entries()]
    .map(([industry, bucket]) => finalizeBucket(bucket, { industry }))
    .sort((a, b) => b.sent - a.sent || b.wonMrr - a.wonMrr || a.industry.localeCompare(b.industry));
  const byCampaign = [...campaignBuckets.entries()]
    .map(([id, bucket]) => finalizeBucket(bucket, {
      campaignId: id,
      name: id === 'unattributed' ? 'Unattributed outreach' : campaignById.get(id)?.name || 'Campaign no longer available',
      status: campaignById.get(id)?.status || null,
    }))
    .sort((a, b) => b.sent - a.sent || b.wonMrr - a.wonMrr || a.name.localeCompare(b.name));
  const byTemplate = [...templateBuckets.entries()]
    .map(([id, bucket]) => finalizeBucket(bucket, { templateId: id }))
    .sort((a, b) => b.sent - a.sent || b.positiveConversations - a.positiveConversations || a.templateId.localeCompare(b.templateId));
  const byFollowUpSequence = [...followUpBuckets.entries()]
    .map(([step, bucket]) => finalizeBucket(bucket, {
      step: Number(step),
      label: Number(step) === 0 ? 'Initial outreach' : `Follow-up ${step}`,
    }))
    .sort((a, b) => a.step - b.step);

  return {
    generatedAt: new Date(nowTime).toISOString(),
    metrics,
    period: periodMetrics,
    byIndustry,
    byCampaign,
    byTemplate,
    byFollowUpSequence,
  };
}
