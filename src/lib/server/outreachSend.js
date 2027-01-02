import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import sanitizeHtml from 'sanitize-html';
import { validateAttachments, AttachmentValidationError } from '@/lib/server/attachmentValidation';
import {
  getServiceSupabase,
  getValidMicrosoftConnection,
  graphFetch,
  graphMessagePayload,
  MicrosoftGraphError,
} from '@/lib/server/microsoftGraph';
import {
  getValidGmailConnection,
  gmailFetch,
  gmailSendPayload,
  GmailError,
  markGmailConnectionRevoked,
} from '@/lib/server/gmail';
import { chooseSendingProvider } from '@/lib/server/mailboxProviders';
import { normalizePipelineStatus, pipelineStageRank } from '@/lib/salesPipeline';
import { normalizeComplianceText } from '@/utils/emailFormatting';
import { getWorkspaceSenderIdentity } from '@/lib/server/senderIdentity';

const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DUPLICATE_STATUSES = new Set(['sending', 'provider_accepted', 'delivery_uncertain', 'sent']);

export class OutreachSendError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'OutreachSendError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

class SendPersistenceError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'SendPersistenceError';
    this.code = 'send_persistence_failed';
    this.cause = cause;
  }
}

class ProviderConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProviderConfigurationError';
    this.code = 'not_configured';
  }
}

const now = () => new Date().toISOString();

const sanitizeMessageHtml = (html) => sanitizeHtml(html, {
  allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'ul', 'ol', 'li', 'a', 'blockquote'],
  allowedAttributes: { a: ['href'] },
  allowedSchemes: ['https', 'http', 'mailto'],
  transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer' }, true) },
});

const service = () => getServiceSupabase();

const updateDurableMessage = async ({ accountId, messageRecordId, updates, attemptId }) => {
  let query = service()
    .from('lead_messages')
    .update({ ...updates, updated_at: now() })
    .eq('id', messageRecordId)
    .eq('account_id', accountId);
  if (attemptId) query = query.eq('send_attempt_id', attemptId);
  const { data, error } = await query.select().maybeSingle();
  if (error) throw new SendPersistenceError('Could not persist the email delivery state.', error);
  return data;
};

const finishDurableMessage = async ({ accountId, messageRecordId, attemptId, outcome }) =>
  updateDurableMessage({ accountId, messageRecordId, attemptId, updates: outcome });

const loadMessage = async ({ accountId, messageRecordId }) => {
  const { data, error } = await service()
    .from('lead_messages')
    .select('*')
    .eq('id', messageRecordId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw new SendPersistenceError('Could not inspect the durable email record.', error);
  return data;
};

const loadPersistedAttachments = async ({ accountId, messageRecordId }) => {
  const { data, error } = await service()
    .from('message_attachments')
    .select('filename,content_type,size_bytes,content_base64')
    .eq('account_id', accountId)
    .eq('message_id', messageRecordId)
    .order('created_at', { ascending: true });
  if (error) throw new SendPersistenceError('Could not load durable message attachments.', error);
  return (data || []).map((attachment) => ({
    filename: attachment.filename,
    contentType: attachment.content_type,
    size: attachment.size_bytes,
    content: attachment.content_base64,
  }));
};

const claimApprovedMessage = async ({ accountId, messageRecordId, provider, userId }) => {
  const attemptId = randomUUID();
  const { data, error } = await service().rpc('claim_outreach_message', {
    p_account_id: accountId,
    p_message_id: messageRecordId,
    p_attempt_id: attemptId,
    p_user_id: userId,
    p_provider: provider,
  });
  if (error) throw new SendPersistenceError('Could not claim the durable email record.', error);
  return { record: data || null, attemptId };
};

const providerOutcomeIsUncertain = (error) => {
  if (error instanceof ProviderConfigurationError || error instanceof AttachmentValidationError) return false;
  if (error instanceof MicrosoftGraphError || error instanceof GmailError) {
    if (['mailbox_disconnected', 'token_refresh_failed', 'token_decode_failed', 'mailbox_unavailable', 'not_configured', 'mailbox_identity_mismatch'].includes(error.code)) return false;
    return !error.status || error.status >= 500;
  }
  return true;
};

const markProviderFailure = async ({ accountId, messageRecordId, attemptId, provider, uncertain, message }) =>
  finishDurableMessage({
    accountId,
    messageRecordId,
    attemptId,
    outcome: {
      status: uncertain ? 'delivery_uncertain' : 'failed',
      provider,
      error: message || (uncertain
        ? 'The provider outcome could not be confirmed. Do not retry automatically.'
        : 'The email provider rejected the message.'),
    },
  });

const sendWithMicrosoft = async ({ accountId, record, attachments }) => {
  const { accessToken, connection } = await getValidMicrosoftConnection(accountId);
  if (record.sender_email && record.sender_email.toLowerCase() !== connection.email.toLowerCase()) {
    const error = new MicrosoftGraphError('The approved sender does not match the connected mailbox.', 'mailbox_identity_mismatch');
    error.status = 403;
    throw error;
  }

  const payload = graphMessagePayload({
    to: record.recipient_email,
    subject: record.subject,
    body: record.body,
    html: record.html_body ? sanitizeMessageHtml(record.html_body) : undefined,
    attachments,
    inReplyTo: record.reply_to_internet_message_id,
  });
  const draft = await graphFetch('/me/messages', {
    method: 'POST',
    accessToken,
    body: payload.message,
  });
  try {
    await graphFetch(`/me/messages/${draft.id}/send`, { method: 'POST', accessToken, body: {} });
  } catch (error) {
    await graphFetch(`/me/messages/${draft.id}`, { method: 'DELETE', accessToken }).catch(() => null);
    throw error;
  }
  return {
    provider: 'microsoft',
    providerAccepted: true,
    messageId: draft.id || null,
    conversationId: draft.conversationId || null,
    internetMessageId: draft.internetMessageId || null,
    sender: connection.email,
    attachmentCount: attachments.length,
    message: 'Email accepted by Microsoft Graph',
  };
};

const sendWithGmail = async ({ accountId, record, attachments }) => {
  const { accessToken, connection } = await getValidGmailConnection(accountId);
  if (record.sender_email && record.sender_email.toLowerCase() !== connection.email.toLowerCase()) {
    const error = new GmailError('The approved sender does not match the connected Gmail mailbox.', 'mailbox_identity_mismatch');
    error.status = 403;
    throw error;
  }

  try {
    const sent = await gmailFetch('/messages/send', {
      method: 'POST',
      accessToken,
      body: gmailSendPayload({
        from: connection.email,
        to: record.recipient_email,
        subject: record.subject,
        body: record.body,
        html: record.html_body ? sanitizeMessageHtml(record.html_body) : undefined,
        attachments,
        threadId: record.conversation_id,
        inReplyTo: record.reply_to_internet_message_id,
      }),
    });
    let internetMessageId = null;
    if (sent?.id) {
      try {
        const metadataQuery = new URLSearchParams({ format: 'metadata' });
        metadataQuery.append('metadataHeaders', 'Message-ID');
        const stored = await gmailFetch(`/messages/${encodeURIComponent(sent.id)}?${metadataQuery}`, { accessToken });
        internetMessageId = (stored?.payload?.headers || []).find((header) => String(header.name || '').toLowerCase() === 'message-id')?.value || null;
      } catch {
        internetMessageId = null;
      }
    }
    return {
      provider: 'gmail',
      providerAccepted: true,
      messageId: sent?.id || null,
      conversationId: sent?.threadId || null,
      internetMessageId,
      sender: connection.email,
      attachmentCount: attachments.length,
      message: 'Email accepted by Gmail',
    };
  } catch (error) {
    if (error instanceof GmailError && error.status === 401) {
      await markGmailConnectionRevoked(accountId, connection.id).catch(() => null);
    }
    throw error;
  }
};

const sendWithLegacySmtp = async ({ record, attachments }) => {
  const smtpHost = process.env.SMTP_HOST || 'smtp.office365.com';
  const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  if (!smtpUser || !smtpPass) throw new ProviderConfigurationError('Email sending is not configured.');

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    requireTLS: smtpPort !== 465,
    auth: { user: smtpUser, pass: smtpPass },
  });
  const displayName = String(record.from_name || 'Minor Cleaning Service').replace(/["\r\n<>]/g, '').slice(0, 100);
  const info = await transporter.sendMail({
    from: `"${displayName}" <${smtpUser}>`,
    to: record.recipient_email,
    subject: record.subject,
    text: record.body,
    ...(record.html_body ? { html: sanitizeMessageHtml(record.html_body) } : {}),
    replyTo: smtpUser,
    attachments,
  });
  return {
    provider: 'legacy_smtp',
    providerAccepted: true,
    messageId: info.messageId || null,
    attachmentCount: attachments.length,
    message: 'Email accepted by the configured email provider',
  };
};

const validateMessageForSend = (record) => {
  if (!record) throw new OutreachSendError(404, 'message_not_found', 'The durable message record was not found.');
  const to = String(record.recipient_email || '');
  const subject = String(record.subject || '');
  const body = String(record.body || '');
  if (!to || !subject || !body) throw new OutreachSendError(400, 'missing_fields', 'The durable message is missing recipient, subject, or body.');
  if (to.length > 254 || !EMAIL_PATTERN.test(to)) throw new OutreachSendError(400, 'invalid_recipient', 'The durable message recipient is invalid.');
  if (subject.length > 300 || /[\r\n]/.test(subject)) throw new OutreachSendError(400, 'invalid_subject', 'The durable message subject is invalid.');
  if (body.length > 20000 || Buffer.byteLength(body, 'utf8') > 50000) throw new OutreachSendError(400, 'message_too_long', 'The durable message body is too long.');
  if (record.html_body && record.html_body.length > 50000) throw new OutreachSendError(400, 'invalid_html', 'The durable HTML message is too long.');
};

const notSendableError = (record) => {
  if (!record) return new OutreachSendError(404, 'message_not_found', 'The durable message record was not found.');
  if (DUPLICATE_STATUSES.has(record.status) || record.provider_attempted_at || record.sent_at) {
    return new OutreachSendError(409, 'duplicate_send_prohibited', 'This message already has a provider attempt. Do not retry it automatically.', {
      deliveryStatus: record.status,
    });
  }
  if (record.status !== 'approved') {
    return new OutreachSendError(409, 'message_not_approved', 'Only currently approved durable messages can enter the sending lifecycle.');
  }
  return new OutreachSendError(409, 'message_not_sendable', 'The approved message is not currently eligible to send. Check campaign state, suppression, daily limit, and approval integrity.');
};

const advanceLeadAfterAcceptedSend = async ({ accountId, leadId }) => {
  if (!leadId) return;
  const client = service();
  const { data: lead, error: leadError } = await client
    .from('leads')
    .select('id,status')
    .eq('account_id', accountId)
    .eq('id', leadId)
    .maybeSingle();
  if (leadError || !lead) return;
  const currentStatus = normalizePipelineStatus(lead.status);
  if (['won', 'lost'].includes(currentStatus) || pipelineStageRank(currentStatus) >= pipelineStageRank('contacted')) return;
  await client
    .from('leads')
    .update({ status: 'contacted', updated_at: now() })
    .eq('account_id', accountId)
    .eq('id', leadId);
};

export async function sendApprovedMessage({ accountId, userId, messageRecordId }) {
  if (!UUID_PATTERN.test(String(messageRecordId || ''))) {
    throw new OutreachSendError(400, 'invalid_message_record', 'The durable message record is invalid.');
  }
  let selection;
  try {
    selection = await chooseSendingProvider(accountId);
  } catch (error) {
    throw new OutreachSendError(409, error.code || 'mailbox_provider_unavailable', error.message || 'The selected mailbox provider is unavailable.');
  }
  const provider = selection?.provider;
  if (!provider) throw new OutreachSendError(503, 'sending_disabled', 'Server email sending is disabled. Connect Gmail or Microsoft 365, or explicitly enable legacy SMTP.');

  const existing = await loadMessage({ accountId, messageRecordId });
  validateMessageForSend(existing);
  if (existing.status !== 'approved' || !existing.approved_at || !existing.approved_by) throw notSendableError(existing);
  if (existing.scheduled_for && new Date(existing.scheduled_for).getTime() > Date.now()) {
    throw new OutreachSendError(409, 'message_not_due', 'This approved follow-up is not due yet and cannot enter the sending lifecycle.');
  }

  if (process.env.OUTREACH_LIVE_SENDING_ENABLED !== 'true') {
    const allowed = String(process.env.OUTREACH_APPROVED_TEST_RECIPIENTS || '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean);
    if (!allowed.includes(existing.recipient_email.toLowerCase())) {
      throw new OutreachSendError(403, 'live_sending_disabled', 'Live outreach is disabled. Only explicitly allowlisted test recipients can be sent.');
    }
  } else {
    const senderIdentity = await getWorkspaceSenderIdentity(accountId).catch(() => null);
    const postalAddress = String(senderIdentity?.mailing_address || process.env.MCS_POSTAL_ADDRESS || '').trim();
    const body = normalizeComplianceText(existing.body);
    const hasPostalAddress = postalAddress && body.includes(normalizeComplianceText(postalAddress));
    const hasOptOut = /(no thanks|opt[- ]?out|unsubscribe|remove you|stop.*email)/i.test(existing.body || '');
    if (!hasPostalAddress || !hasOptOut) {
      throw new OutreachSendError(403, 'outreach_compliance_incomplete', 'Live outreach requires the configured accurate postal address and opt-out language in the approved message body.');
    }
  }

  const attachments = await loadPersistedAttachments({ accountId, messageRecordId });
  let validatedAttachments;
  try {
    validatedAttachments = validateAttachments(attachments);
  } catch (error) {
    if (error instanceof AttachmentValidationError) throw new OutreachSendError(422, 'invalid_attachment', error.message);
    throw error;
  }
  const claim = await claimApprovedMessage({ accountId, messageRecordId, provider, userId });
  if (!claim.record) throw notSendableError(existing);

  let outcome;
  try {
    outcome = provider === 'microsoft'
      ? await sendWithMicrosoft({ accountId, record: claim.record, attachments: validatedAttachments })
      : provider === 'gmail'
        ? await sendWithGmail({ accountId, record: claim.record, attachments: validatedAttachments })
        : await sendWithLegacySmtp({ record: claim.record, attachments: validatedAttachments });
  } catch (providerError) {
    const uncertain = providerOutcomeIsUncertain(providerError);
    try {
      await markProviderFailure({
        accountId,
        messageRecordId,
        attemptId: claim.attemptId,
        provider,
        uncertain,
        message: providerError.code === 'mailbox_identity_mismatch' ? providerError.message : null,
      });
    } catch {
      throw new OutreachSendError(503, 'send_persistence_failed', 'The provider outcome could not be saved. Do not retry this message automatically.', { deliveryStatus: 'unknown' });
    }
    if (provider === 'microsoft' && providerError instanceof MicrosoftGraphError
        && ['mailbox_disconnected', 'token_refresh_failed', 'token_decode_failed', 'mailbox_unavailable'].includes(providerError.code)) {
      throw new OutreachSendError(503, 'mailbox_disconnected', 'Microsoft 365 is disconnected or authorization has expired. Reconnect the mailbox before sending.');
    }
    if (provider === 'gmail' && providerError instanceof GmailError
        && ['mailbox_disconnected', 'token_refresh_failed', 'token_decode_failed', 'mailbox_unavailable'].includes(providerError.code)) {
      throw new OutreachSendError(503, 'mailbox_disconnected', 'Gmail is disconnected or authorization has expired. Reconnect the mailbox before sending.');
    }
    if (providerError.code === 'mailbox_identity_mismatch') {
      throw new OutreachSendError(403, 'mailbox_identity_mismatch', providerError.message);
    }
    if (providerError instanceof ProviderConfigurationError) throw new OutreachSendError(503, 'not_configured', 'Email sending is not configured.');
    throw new OutreachSendError(502, 'provider_error', provider === 'microsoft'
      ? 'Microsoft Graph could not send the email.'
      : provider === 'gmail'
        ? 'Gmail could not send the email.'
        : 'The email provider could not send the email.');
  }

  const acceptedAt = now();
  let messageRecord;
  try {
    messageRecord = await finishDurableMessage({
      accountId,
      messageRecordId,
      attemptId: claim.attemptId,
      outcome: {
        status: 'provider_accepted',
        provider: outcome.provider,
        provider_message_id: outcome.messageId,
        conversation_id: outcome.conversationId || null,
        internet_message_id: outcome.internetMessageId || null,
        provider_accepted_at: acceptedAt,
        sent_at: acceptedAt,
        sent_by: userId,
        error: null,
      },
    });
    if (!messageRecord) throw new SendPersistenceError('The claimed email record could not be finalized.');
  } catch {
    try {
      await finishDurableMessage({
        accountId,
        messageRecordId,
        attemptId: claim.attemptId,
        outcome: {
          status: 'delivery_uncertain',
          provider: outcome.provider,
          error: 'The provider accepted the email, but that result could not be persisted. Do not retry automatically.',
        },
      });
    } catch {
      // The message remains claimed with a provider attempt and cannot be retried.
    }
    throw new OutreachSendError(503, 'delivery_uncertain', 'The provider accepted the email, but FluxOne could not save that result. Do not retry it automatically.', {
      providerAccepted: true,
      deliveryUncertain: true,
    });
  }

  await advanceLeadAfterAcceptedSend({ accountId, leadId: messageRecord.lead_id || claim.record.lead_id }).catch(() => null);
  return { success: true, ...outcome, messageRecord };
}

export async function processApprovedMessages({ accountId, userId, limit = 1, messageId = null }) {
  const max = Math.min(Math.max(Number(limit) || 1, 1), 10);
  if (messageId && !UUID_PATTERN.test(String(messageId))) {
    throw new OutreachSendError(400, 'invalid_message_record', 'The selected durable message record is invalid.');
  }
  let query = service()
    .from('lead_messages')
    .select('id')
    .eq('account_id', accountId)
    .eq('status', 'approved')
    .eq('direction', 'outbound')
    .or(`scheduled_for.is.null,scheduled_for.lte.${new Date().toISOString()}`)
    .order('approved_at', { ascending: true })
    .limit(max);
  if (messageId) query = query.eq('id', messageId);
  const { data, error } = await query;
  if (error) throw new SendPersistenceError('Could not inspect approved outreach.', error);

  const results = [];
  for (const item of data || []) {
    try {
      results.push({ id: item.id, ...(await sendApprovedMessage({ accountId, userId, messageRecordId: item.id })) });
    } catch (sendError) {
      results.push({ id: item.id, success: false, code: sendError.code || 'send_failed', error: sendError.message });
    }
  }
  return { processed: results.length, results };
}
