import { generateMessage } from '@/services/messageGenerator';
import { getServiceSupabase } from '@/lib/server/microsoftGraph';
import { getWorkspaceSenderIdentity, senderMessageOptions } from '@/lib/server/senderIdentity';

const asArray = (value) => (Array.isArray(value) ? value : []);

export function addBusinessDays(dateValue, days) {
  const date = new Date(dateValue);
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 9));
  let remaining = Math.max(Number(days) || 0, 0);
  while (remaining > 0) {
    result.setUTCDate(result.getUTCDate() + 1);
    if (result.getUTCDay() !== 0 && result.getUTCDay() !== 6) remaining -= 1;
  }
  return result;
}

const nextFollowUpNumber = (messages, parentId) => Math.max(0, ...messages.filter((message) => message.parent_message_id === parentId).map((message) => Number(message.follow_up_number || 0)));

const relevantReplyExists = (replies, messageId) => replies.some((reply) => reply.original_message_id === messageId && reply.disposition !== 'ignored');

export async function prepareDueFollowUps({ accountId, userId, limit = 10 }) {
  const service = getServiceSupabase();
  const max = Math.min(Math.max(Number(limit) || 10, 1), 25);
  const senderIdentity = await getWorkspaceSenderIdentity(accountId).catch(() => null);
  const outreachIdentity = senderMessageOptions(senderIdentity || {}, {
    postalAddress: senderIdentity?.mailing_address || process.env.MCS_POSTAL_ADDRESS || '',
  });
  const [{ data: originals, error: originalError }, { data: campaigns, error: campaignError }, { data: suppressions, error: suppressionError }, { data: replies, error: replyError }, { data: leads, error: leadError }] = await Promise.all([
    service.from('lead_messages').select('*').eq('account_id', accountId).in('status', ['provider_accepted', 'sent']).eq('direction', 'outbound').is('parent_message_id', null).order('provider_accepted_at', { ascending: true }).limit(100),
    service.from('lead_campaigns').select('*').eq('account_id', accountId),
    service.from('contact_suppressions').select('email').eq('account_id', accountId).is('resolved_at', null),
    service.from('outreach_replies').select('original_message_id,disposition').eq('account_id', accountId),
    service.from('leads').select('*').eq('account_id', accountId),
  ]);
  for (const error of [originalError, campaignError, suppressionError, replyError, leadError]) if (error) throw error;

  const originalIds = asArray(originals).map((message) => message.id);
  const { data: children, error: childError } = originalIds.length
    ? await service.from('lead_messages').select('*').eq('account_id', accountId).in('parent_message_id', originalIds)
    : { data: [], error: null };
  if (childError) throw childError;

  const campaignById = new Map(asArray(campaigns).map((campaign) => [campaign.id, campaign]));
  const leadById = new Map(asArray(leads).map((lead) => [lead.id, lead]));
  const suppressed = new Set(asArray(suppressions).map((item) => item.email.toLowerCase()));
  const results = [];

  for (const original of asArray(originals)) {
    if (results.length >= max) break;
    const campaign = campaignById.get(original.campaign_id);
    if (!campaign || campaign.status !== 'active') continue;
    if (original.replied_at || relevantReplyExists(asArray(replies), original.id)) continue;
    if (suppressed.has(String(original.recipient_email || '').toLowerCase())) continue;

    const intervals = asArray(campaign.follow_up_intervals_business_days).map(Number).filter((value) => value > 0);
    const nextNumber = nextFollowUpNumber(asArray(children), original.id) + 1;
    if (nextNumber > Number(campaign.max_follow_ups || 2) || nextNumber > intervals.length) continue;
    const dueAt = addBusinessDays(original.provider_accepted_at || original.sent_at, intervals[nextNumber - 1]);
    if (dueAt > new Date()) continue;

    const lead = leadById.get(original.lead_id);
    if (!lead) continue;
    const generated = generateMessage(lead, {
      tone: 'professional',
      angle: 'specificService',
      messageType: `followup${Math.min(nextNumber, 3)}`,
      ...outreachIdentity,
      senderCity: 'Sioux Falls',
    });
    const { data: followUp, error: insertError } = await service
      .from('lead_messages')
      .insert({
        account_id: accountId,
        lead_id: original.lead_id,
        campaign_id: original.campaign_id,
        parent_message_id: original.id,
        follow_up_number: nextNumber,
        requires_approval: true,
        subject: generated.subject,
        body: generated.body,
        template_id: `mcs-followup${nextNumber}`,
        status: 'scheduled',
        recipient_email: original.recipient_email,
        sender_email: original.sender_email,
        conversation_id: original.conversation_id,
        reply_to_internet_message_id: original.internet_message_id,
        direction: 'outbound',
        provider: 'manual',
        scheduled_for: dueAt.toISOString(),
        created_by: userId,
      })
      .select()
      .single();
    if (insertError) {
      if (insertError.code !== '23505') throw insertError;
      continue;
    }
    await service.from('lead_activities').insert({
      account_id: accountId,
      lead_id: original.lead_id,
      activity_type: 'follow_up_scheduled',
      description: `Follow-up ${nextNumber} scheduled for human approval.`,
      metadata: { original_message_id: original.id, follow_up_message_id: followUp.id, due_at: dueAt.toISOString() },
    });
    results.push({ id: followUp.id, originalMessageId: original.id, followUpNumber: nextNumber, scheduledFor: dueAt.toISOString() });
  }
  return { prepared: results.length, results };
}
