import { getServiceSupabase, getValidMicrosoftConnection, graphFetch } from '@/lib/server/microsoftGraph';
import { getValidGmailConnection, gmailFetch, GMAIL_READONLY_SCOPE } from '@/lib/server/gmail';
import { getSelectedMailboxConnection } from '@/lib/server/mailboxProviders';
import { normalizePipelineStatus, pipelineStageRank } from '@/lib/salesPipeline';

const now = () => new Date().toISOString();
const asArray = (value) => (Array.isArray(value) ? value : []);
const normalizeSubject = (value) => String(value || '')
  .replace(/^(re|fw|fwd|automatic reply|auto reply|out of office):\s*/i, '')
  .trim()
  .toLowerCase();


const htmlToText = (html) => String(html || '')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'")
  .replace(/[ \t]+/g, ' ')
  .replace(/\n[ \t]+/g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();
const limitBodyText = (value) => String(value || '').replace(/\0/g, '').trim().slice(0, 20000);
const bodyTextForMessage = (message) => {
  const content = message.body?.content;
  if (content) return limitBodyText(message.body?.contentType === 'html' ? htmlToText(content) : content);
  return limitBodyText(message.bodyText || message.bodyPreview || '');
};

export function classifyReply(message) {
  const text = `${message.subject || ''}\n${message.bodyPreview || ''}`.toLowerCase();
  if (/\b(unsubscribe|opt[- ]?out|remove me|do not email|stop emailing|take me off)\b/.test(text)) return 'opt_out';
  if (/\b(undeliverable|delivery failed|delivery failure|returned mail|mailbox unavailable|address rejected|recipient not found)\b/.test(text)) return 'delivery_failure';
  if (/\b(out of office|automatic reply|auto[- ]?reply|vacation|away from the office|returning on)\b/.test(text)) return 'out_of_office';
  if (/\b(walk\s?through|walkthrough|site visit|visit our|tour the|come by|schedule a time)\b/.test(text)) return 'requested_walkthrough';
  if (/\b(more information|more info|details|pricing|quote|proposal|send me information|tell me more)\b/.test(text)) return 'requested_information';
  if (/\b(wrong (person|contact|department)|not the right (person|contact)|forward(ed)? this|contact someone else)\b/.test(text)) return 'wrong_contact';
  if (/\b(not interested|no thanks|no thank you|pass\b|decline|already have (a )?(cleaner|cleaning)|we are set)\b/.test(text)) return 'not_interested';
  if (/\b(interested|yes|sounds good|tell me|call me|schedule|book|quote us|get a quote|what would it cost)\b/.test(text)) return 'interested';
  return 'needs_human_review';
}

const findOriginalMessage = async (service, { accountId, message }) => {
  const conversationId = message.conversationId || null;
  if (conversationId) {
    const { data, error } = await service
      .from('lead_messages')
      .select('*')
      .eq('account_id', accountId)
      .eq('conversation_id', conversationId)
      .in('status', ['provider_accepted', 'sent'])
      .order('provider_accepted_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (data) return data;
  }

  const sender = (message.from?.emailAddress?.address || '').toLowerCase();
  if (!sender) return null;
  const { data: candidates, error } = await service
    .from('lead_messages')
    .select('*')
    .eq('account_id', accountId)
    .ilike('recipient_email', sender)
    .in('status', ['provider_accepted', 'sent'])
    .order('provider_accepted_at', { ascending: false })
    .limit(10);
  if (error) throw error;
  const normalized = normalizeSubject(message.subject);
  return asArray(candidates).find((candidate) => normalizeSubject(candidate.subject) === normalized || normalized.includes(normalizeSubject(candidate.subject))) || null;
};

const cancelPendingFollowUps = async (service, { accountId, originalMessageId }) => {
  const { error } = await service
    .from('lead_messages')
    .update({
      status: 'cancelled',
      approved_at: null,
      approved_by: null,
      approval_fingerprint: null,
      scheduled_for: null,
      error: 'A relevant reply cancelled this pending follow-up.',
      updated_at: now(),
    })
    .eq('account_id', accountId)
    .eq('parent_message_id', originalMessageId)
    .in('status', ['scheduled', 'approved']);
  if (error) throw error;
};

const suppressSender = async (service, reply, classification) => {
  if (classification !== 'opt_out' && classification !== 'delivery_failure' && classification !== 'wrong_contact') return;
  const reason = classification === 'opt_out' ? 'opt_out' : classification === 'delivery_failure' ? 'bounce' : 'wrong_contact';
  const { error } = await service
    .from('contact_suppressions')
    .upsert({
      account_id: reply.account_id,
      lead_id: reply.lead_id,
      email: reply.sender_email,
      reason,
      source: classification === 'delivery_failure' ? 'provider' : 'reply',
      metadata: { reply_id: reply.id, classification },
      resolved_at: null,
      updated_at: now(),
    }, { onConflict: 'account_id,email' });
  if (error) throw error;
};



const updateLeadDisposition = async (service, reply, classification) => {
  if (!reply.lead_id) return;
  let desiredStatus = null;
  if (classification === 'interested' || classification === 'requested_information' || classification === 'requested_walkthrough') desiredStatus = 'interested';
  else if (classification === 'not_interested' || classification === 'opt_out') desiredStatus = 'lost';
  else if (classification === 'wrong_contact') desiredStatus = 'contacted';
  else if (classification !== 'delivery_failure') desiredStatus = 'responded';
  if (!desiredStatus) return;

  const { data: lead, error: leadError } = await service
    .from('leads')
    .select('id,status')
    .eq('account_id', reply.account_id)
    .eq('id', reply.lead_id)
    .maybeSingle();
  if (leadError) throw leadError;
  if (!lead) return;
  const currentStatus = normalizePipelineStatus(lead.status);
  const currentRank = pipelineStageRank(currentStatus);
  const desiredRank = pipelineStageRank(desiredStatus);
  if (currentStatus === 'won') return;
  if (currentStatus === 'lost' && desiredStatus !== 'lost') return;
  if (desiredStatus !== 'lost' && currentRank > desiredRank) return;
  if (currentStatus === desiredStatus) return;

  const { error } = await service
    .from('leads')
    .update({ status: desiredStatus, updated_at: now() })
    .eq('account_id', reply.account_id)
    .eq('id', reply.lead_id);
  if (error) throw error;
};

export async function updateReplyDisposition({ accountId, userId, replyId, disposition, classification }) {
  const service = getServiceSupabase();
  const allowedDispositions = ['open', 'resolved', 'ignored'];
  const allowedClassifications = [
    'interested', 'requested_information', 'requested_walkthrough', 'wrong_contact',
    'not_interested', 'out_of_office', 'opt_out', 'delivery_failure', 'needs_human_review',
  ];
  if (!allowedDispositions.includes(disposition)) throw new Error('Unsupported reply disposition.');
  if (classification && !allowedClassifications.includes(classification)) throw new Error('Unsupported reply classification.');
  const nextClassification = classification || null;
  const updates = {
    disposition,
    resolved_at: disposition === 'open' ? null : now(),
    resolved_by: disposition === 'open' ? null : userId,
    updated_at: now(),
    ...(classification ? { classification } : {}),
  };
  if (nextClassification) {
    updates.requires_attention = disposition === 'open' && ['interested', 'requested_information', 'requested_walkthrough', 'opt_out', 'delivery_failure', 'needs_human_review'].includes(nextClassification);
  } else if (disposition !== 'open') {
    updates.requires_attention = false;
  }
  const { data: reply, error } = await service
    .from('outreach_replies')
    .update(updates)
    .eq('account_id', accountId)
    .eq('id', replyId)
    .select()
    .single();
  if (error) throw error;
  if ((classification || reply.classification) === 'opt_out') await suppressSender(service, reply, 'opt_out');
  if (classification) await updateLeadDisposition(service, reply, classification);
  return reply;
}

const persistCorrelatedReply = async (service, { accountId, connection, provider, message, original }) => {
  const sender = (message.from?.emailAddress?.address || '').toLowerCase();
  if (!sender) return null;
  const { data: existingReply, error: existingError } = await service
    .from('outreach_replies')
    .select('id')
    .eq('account_id', accountId)
    .eq('provider', provider)
    .eq('provider_message_id', message.id)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existingReply) return null;

  const classification = classifyReply(message);
  const replyRow = {
    account_id: accountId,
    lead_id: original.lead_id,
    campaign_id: original.campaign_id,
    original_message_id: original.id,
    mailbox_connection_id: connection.id,
    provider,
    provider_message_id: message.id,
    conversation_id: message.conversationId || null,
    internet_message_id: message.internetMessageId || null,
    sender_email: sender,
    recipient_email: message.toRecipients?.[0]?.emailAddress?.address?.toLowerCase() || connection.email,
    subject: message.subject || '',
    body_preview: message.bodyPreview || '',
    body_text: bodyTextForMessage(message),
    received_at: message.receivedDateTime || now(),
    classification,
    disposition: 'open',
    requires_attention: ['interested', 'requested_information', 'requested_walkthrough', 'opt_out', 'delivery_failure', 'needs_human_review'].includes(classification),
    raw_summary: {
      fromName: message.from?.emailAddress?.name || null,
      correlation: original.conversation_id === message.conversationId ? 'conversation_id' : 'recipient_subject',
    },
    updated_at: now(),
  };
  const { data: reply, error: replyError } = await service
    .from('outreach_replies')
    .insert(replyRow)
    .select()
    .single();
  if (replyError) {
    if (replyError.code === '23505') return null;
    throw replyError;
  }

  await service
    .from('lead_messages')
    .update({ replied_at: reply.received_at, status: 'sent', updated_at: now() })
    .eq('account_id', accountId)
    .eq('id', original.id);
  await cancelPendingFollowUps(service, { accountId, originalMessageId: original.id });
  await suppressSender(service, reply, classification);
  await updateLeadDisposition(service, reply, classification);
  await service.from('lead_activities').insert({
    account_id: accountId,
    lead_id: original.lead_id,
    activity_type: 'reply_received',
    description: `Reply classified as ${classification.replace(/_/g, ' ')}.`,
    metadata: { reply_id: reply.id, original_message_id: original.id, classification },
  });
  return { id: reply.id, classification, requiresAttention: reply.requires_attention };
};

export async function syncMicrosoftReplies({ accountId, limit = 25 }) {
  const service = getServiceSupabase();
  const { accessToken, connection } = await getValidMicrosoftConnection(accountId);
  const scopes = asArray(connection.scopes).join(' ').toLowerCase();
  if (!scopes.includes('mail.read')) {
    const error = new Error('Microsoft Mail.Read is not granted. Add the delegated permission, set MICROSOFT_ENABLE_MAIL_READ=true, and reconnect the mailbox.');
    error.code = 'mail_read_not_enabled';
    throw error;
  }

  const pageSize = Math.min(Math.max(Number(limit) || 25, 1), 50);
  const response = await graphFetch(`/me/mailFolders/inbox/messages?${new URLSearchParams({
    '$top': String(pageSize),
    '$orderby': 'receivedDateTime desc',
    '$select': 'id,conversationId,internetMessageId,subject,bodyPreview,body,from,toRecipients,receivedDateTime,isDraft',
  })}`, { accessToken });
  const messages = asArray(response.value).filter((message) => !message.isDraft);
  const results = [];
  let correlated = 0;

  for (const message of messages) {
    const original = await findOriginalMessage(service, { accountId, message });
    if (!original) continue;
    correlated += 1;
    const persisted = await persistCorrelatedReply(service, { accountId, connection, provider: 'microsoft', message, original });
    if (persisted) results.push(persisted);
  }

  await service
    .from('mailbox_connections')
    .update({ last_sync_at: now(), last_error: null, updated_at: now() })
    .eq('account_id', accountId)
    .eq('id', connection.id);
  return { scanned: messages.length, correlated, synced: results.length, results };
}

const headerValue = (headers, name) => asArray(headers).find((header) => String(header.name || '').toLowerCase() === name.toLowerCase())?.value || '';
const addressFromHeader = (value) => {
  const text = String(value || '').trim();
  const match = text.match(/<([^<>]+)>/) || text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return (match ? (match[1] || match[0]) : '').trim().toLowerCase();
};
const nameFromHeader = (value) => {
  const text = String(value || '').trim();
  const bracket = text.indexOf('<');
  return (bracket > 0 ? text.slice(0, bracket).trim().replace(/^"|"$/g, '') : '');
};

const decodeGmailData = (data) => Buffer.from(String(data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

export function extractGmailBodyText(payload) {
  const findPart = (part, mimeType) => {
    if (!part) return '';
    if (part.mimeType === mimeType && part.body?.data) return decodeGmailData(part.body.data);
    for (const child of asArray(part.parts)) {
      const found = findPart(child, mimeType);
      if (found) return found;
    }
    return '';
  };
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) return limitBodyText(decodeGmailData(payload.body.data));
  if (payload.mimeType === 'text/html' && payload.body?.data) return limitBodyText(htmlToText(decodeGmailData(payload.body.data)));
  return limitBodyText(findPart(payload, 'text/plain') || htmlToText(findPart(payload, 'text/html')));
}

export function normalizeGmailMessage(message) {
  const headers = message.payload?.headers || [];
  const from = headerValue(headers, 'From');
  const to = headerValue(headers, 'To');
  const internalDate = Number(message.internalDate || 0);
  return {
    id: message.id,
    conversationId: message.threadId || null,
    internetMessageId: headerValue(headers, 'Message-ID') || null,
    subject: headerValue(headers, 'Subject'),
    bodyPreview: message.snippet || '',
    bodyText: extractGmailBodyText(message.payload) || message.snippet || '',
    from: { emailAddress: { address: addressFromHeader(from), name: nameFromHeader(from) } },
    toRecipients: [{ emailAddress: { address: addressFromHeader(to) } }],
    receivedDateTime: internalDate ? new Date(internalDate).toISOString() : now(),
    labelIds: asArray(message.labelIds),
  };
}

export async function syncGmailReplies({ accountId, limit = 25 }) {
  const service = getServiceSupabase();
  const { accessToken, connection } = await getValidGmailConnection(accountId);
  const scopes = asArray(connection.scopes);
  if (!scopes.includes(GMAIL_READONLY_SCOPE)) {
    const error = new Error('Gmail read-only permission is not granted. Enable GMAIL_ENABLE_REPLY_SYNC and reconnect the mailbox with the Gmail readonly scope.');
    error.code = 'mail_read_not_enabled';
    throw error;
  }

  const pageSize = Math.min(Math.max(Number(limit) || 25, 1), 50);
  const listQuery = new URLSearchParams({ maxResults: String(pageSize) });
  listQuery.append('labelIds', 'INBOX');
  const list = await gmailFetch(`/messages?${listQuery}`, { accessToken });
  const references = asArray(list?.messages);
  const messages = [];
  for (const reference of references) {
    const raw = await gmailFetch(`/messages/${encodeURIComponent(reference.id)}?${new URLSearchParams({ format: 'full' })}`, { accessToken });
    const normalized = normalizeGmailMessage(raw);
    const sender = normalized.from.emailAddress.address;
    if (!normalized.labelIds.includes('INBOX')) continue;
    if (normalized.labelIds.includes('SENT')) continue;
    if (sender && sender === connection.email.toLowerCase()) continue;
    messages.push(normalized);
  }

  const results = [];
  let correlated = 0;
  for (const message of messages) {
    const original = await findOriginalMessage(service, { accountId, message });
    if (!original) continue;
    correlated += 1;
    const persisted = await persistCorrelatedReply(service, { accountId, connection, provider: 'gmail', message, original });
    if (persisted) results.push(persisted);
  }

  await service
    .from('mailbox_connections')
    .update({ last_sync_at: now(), last_error: null, updated_at: now() })
    .eq('account_id', accountId)
    .eq('id', connection.id);
  return { scanned: messages.length, correlated, synced: results.length, results };
}

export async function syncSelectedMailboxReplies({ accountId, limit = 25 }) {
  const connection = await getSelectedMailboxConnection(accountId);
  if (!connection) {
    const error = new Error('No mailbox provider is connected.');
    error.code = 'mailbox_disconnected';
    throw error;
  }
  if (connection.provider === 'gmail') return { provider: 'gmail', ...(await syncGmailReplies({ accountId, limit })) };
  if (connection.provider === 'microsoft') return { provider: 'microsoft', ...(await syncMicrosoftReplies({ accountId, limit })) };
  const error = new Error('The selected mailbox provider does not support reply synchronization.');
  error.code = 'reply_sync_not_supported';
  throw error;
}
