import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import sanitizeHtml from 'sanitize-html';
import { requireMember } from '@/lib/server/auth';
import { validateAttachments, AttachmentValidationError } from '@/lib/server/attachmentValidation';
import { MAX_SEND_EMAIL_REQUEST_BYTES } from '@/lib/attachments';
import {
  getMicrosoftConfig,
  getServiceSupabase,
  getValidMicrosoftConnection,
  graphFetch,
  graphMessagePayload,
  MicrosoftGraphError,
} from '@/lib/server/microsoftGraph';

const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 30;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DUPLICATE_STATUSES = new Set(['sending', 'provider_accepted', 'delivery_uncertain', 'sent']);

const rateBuckets = globalThis.__fluxoneEmailRateBuckets || new Map();
globalThis.__fluxoneEmailRateBuckets = rateBuckets;

const jsonError = (status, code, message, extra = {}) => NextResponse.json({ error: message, code, ...extra }, { status });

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

function checkRateLimit(accountId) {
  const now = Date.now();
  const bucket = rateBuckets.get(accountId) || [];
  const recent = bucket.filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) return false;
  recent.push(now);
  rateBuckets.set(accountId, recent);
  return true;
}

function sanitizeMessageHtml(html) {
  return sanitizeHtml(html, {
    allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'ul', 'ol', 'li', 'a', 'blockquote'],
    allowedAttributes: { a: ['href'] },
    allowedSchemes: ['https', 'http', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer' }, true),
    },
  });
}

async function readLimitedJson(request) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_SEND_EMAIL_REQUEST_BYTES) {
    return { error: jsonError(413, 'request_too_large', 'The email request is too large.') };
  }
  const raw = await request.text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_SEND_EMAIL_REQUEST_BYTES) {
    return { error: jsonError(413, 'request_too_large', 'The email request is too large.') };
  }
  try {
    return { payload: JSON.parse(raw) };
  } catch {
    return { error: jsonError(400, 'invalid_json', 'The email request is not valid JSON.') };
  }
}

const updateDurableMessage = async ({ accountId, messageRecordId, updates, attemptId }) => {
  if (!UUID_PATTERN.test(String(messageRecordId || ''))) return null;
  let query = getServiceSupabase()
    .from('lead_messages')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', messageRecordId)
    .eq('account_id', accountId);
  if (attemptId) query = query.eq('send_attempt_id', attemptId);
  const { data, error } = await query.select().maybeSingle();
  if (error) throw new SendPersistenceError('Could not persist the email delivery state.', error);
  return data;
};

const claimDurableMessage = async ({ accountId, messageRecordId, provider, userId }) => {
  if (messageRecordId == null || messageRecordId === '') return { claimed: false, attemptId: null };
  if (!UUID_PATTERN.test(String(messageRecordId))) {
    return { error: jsonError(400, 'invalid_message_record', 'The durable message record is invalid.') };
  }

  const service = getServiceSupabase();
  const attemptId = randomUUID();
  const attemptedAt = new Date().toISOString();
  const { data: claimed, error: claimError } = await service
    .from('lead_messages')
    .update({
      status: 'sending',
      provider,
      send_attempt_id: attemptId,
      provider_attempted_at: attemptedAt,
      provider_accepted_at: null,
      sent_by: userId,
      error: null,
      updated_at: attemptedAt,
    })
    .eq('id', messageRecordId)
    .eq('account_id', accountId)
    .in('status', ['approved', 'queued', 'scheduled'])
    .is('sent_at', null)
    .is('provider_attempted_at', null)
    .select()
    .maybeSingle();

  if (claimError) throw new SendPersistenceError('Could not claim the durable email record.', claimError);
  if (claimed) return { claimed: true, attemptId, record: claimed };

  const { data: existing, error: lookupError } = await service
    .from('lead_messages')
    .select('status')
    .eq('id', messageRecordId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (lookupError) throw new SendPersistenceError('Could not inspect the durable email record.', lookupError);
  if (!existing) return { error: jsonError(404, 'message_not_found', 'The durable message record was not found.') };
  if (DUPLICATE_STATUSES.has(existing.status)) {
    return {
      error: jsonError(409, 'duplicate_send_prohibited', 'This message already has a provider attempt. Do not retry it automatically.', {
        deliveryStatus: existing.status,
      }),
    };
  }
  return { error: jsonError(409, 'message_not_sendable', 'Only approved, queued or scheduled messages can be sent.') };
};

const finishDurableMessage = async ({ accountId, messageRecordId, attemptId, outcome }) =>
  updateDurableMessage({ accountId, messageRecordId, attemptId, updates: outcome });

const providerOutcomeIsUncertain = (error) => {
  if (error instanceof ProviderConfigurationError) return false;
  if (error instanceof MicrosoftGraphError) {
    if (['mailbox_disconnected', 'token_refresh_failed', 'token_decode_failed', 'mailbox_unavailable', 'not_configured'].includes(error.code)) return false;
    return !error.status || error.status >= 500;
  }
  return true;
};

const markProviderFailure = async ({ accountId, messageRecordId, attemptId, provider, uncertain }) =>
  finishDurableMessage({
    accountId,
    messageRecordId,
    attemptId,
    outcome: {
      status: uncertain ? 'delivery_uncertain' : 'failed',
      provider,
      error: uncertain
        ? 'The provider outcome could not be confirmed. Do not retry automatically.'
        : 'The email provider rejected the message.',
    },
  });

const sendWithMicrosoft = async ({ accountId, to, subject, body, html, attachments }) => {
  const { accessToken, connection } = await getValidMicrosoftConnection(accountId);
  await graphFetch('/me/sendMail', {
    method: 'POST',
    accessToken,
    body: graphMessagePayload({ to, subject, body, html, attachments }),
  });
  return {
    provider: 'microsoft',
    providerAccepted: true,
    messageId: null,
    sender: connection.email,
    attachmentCount: attachments.length,
    message: 'Email accepted by Microsoft Graph',
  };
};

const sendWithLegacySmtp = async ({ to, subject, body, fromName, html, attachments }) => {
  const smtpHost = process.env.SMTP_HOST || 'smtp.office365.com';
  const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;

  if (!smtpUser || !smtpPass) {
    throw new ProviderConfigurationError('Email sending is not configured.');
  }

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    requireTLS: smtpPort !== 465,
    auth: { user: smtpUser, pass: smtpPass },
  });

  const displayName = String(fromName || 'Minor Cleaning Service').replace(/["\r\n<>]/g, '').slice(0, 100);
  const info = await transporter.sendMail({
    from: `"${displayName}" <${smtpUser}>`,
    to,
    subject,
    text: body,
    ...(html ? { html } : {}),
    replyTo: smtpUser,
    attachments,
  });

  return {
    provider: 'legacy_smtp',
    providerAccepted: true,
    messageId: info.messageId,
    attachmentCount: attachments.length,
    message: 'Email accepted by the configured email provider',
  };
};

const providerErrorResponse = (provider, error) => {
  if (provider === 'microsoft' && error instanceof MicrosoftGraphError
      && ['mailbox_disconnected', 'token_refresh_failed', 'token_decode_failed', 'mailbox_unavailable'].includes(error.code)) {
    return jsonError(503, 'mailbox_disconnected', 'Microsoft 365 is disconnected or authorization has expired. Reconnect the mailbox before sending.');
  }
  if (error instanceof ProviderConfigurationError) {
    return jsonError(503, 'not_configured', 'Email sending is not configured.');
  }
  return jsonError(502, 'provider_error', provider === 'microsoft' ? 'Microsoft Graph could not send the email.' : 'The email provider could not send the email.');
};

// Microsoft Graph OAuth is the preferred sender. Legacy SMTP remains available
// only as an explicitly enabled fallback while a workspace is not using Graph.
export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  if (!checkRateLimit(auth.membership.account_id)) {
    return jsonError(429, 'rate_limited', 'Too many email send requests. Wait before trying again.');
  }

  const { payload, error: parseError } = await readLimitedJson(request);
  if (parseError) return parseError;

  try {
    const { to, subject, body, fromName, html, attachments = [], messageRecordId } = payload || {};

    if (typeof to !== 'string' || typeof subject !== 'string' || typeof body !== 'string' || !to || !subject || !body) {
      return jsonError(400, 'missing_fields', 'Missing required fields: to, subject, body');
    }
    if (to.length > 254 || !EMAIL_PATTERN.test(to)) {
      return jsonError(400, 'invalid_recipient', 'Enter one valid recipient email address.');
    }
    if (subject.length > 300 || /[\r\n]/.test(subject)) {
      return jsonError(400, 'invalid_subject', 'The subject is invalid or too long.');
    }
    if (body.length > 20000 || Buffer.byteLength(body, 'utf8') > 50000) {
      return jsonError(400, 'message_too_long', 'The message body is too long.');
    }
    if (html != null && (typeof html !== 'string' || html.length > 50000)) {
      return jsonError(400, 'invalid_html', 'The HTML message is invalid or too long.');
    }

    let validatedAttachments;
    try {
      validatedAttachments = validateAttachments(attachments);
    } catch (validationError) {
      if (validationError instanceof AttachmentValidationError) {
        return jsonError(422, 'invalid_attachment', validationError.message);
      }
      throw validationError;
    }

    const cleanHtml = html ? sanitizeMessageHtml(html) : undefined;
    const microsoftConfig = getMicrosoftConfig();
    const provider = microsoftConfig.configured ? 'microsoft' : process.env.LEGACY_SMTP_ENABLED === 'true' ? 'legacy_smtp' : null;
    if (!provider) {
      return jsonError(503, 'sending_disabled', 'Server email sending is disabled. Connect Microsoft 365 or explicitly enable legacy SMTP.');
    }

    const claim = await claimDurableMessage({
      accountId: auth.membership.account_id,
      messageRecordId,
      provider,
      userId: auth.user.id,
    });
    if (claim.error) return claim.error;

    const send = provider === 'microsoft'
      ? () => sendWithMicrosoft({ accountId: auth.membership.account_id, to, subject, body, html: cleanHtml, attachments: validatedAttachments })
      : () => sendWithLegacySmtp({ to, subject, body, fromName, html: cleanHtml, attachments: validatedAttachments });

    let outcome;
    try {
      outcome = await send();
    } catch (providerError) {
      const uncertain = providerOutcomeIsUncertain(providerError);
      try {
        await markProviderFailure({
          accountId: auth.membership.account_id,
          messageRecordId,
          attemptId: claim.attemptId,
          provider,
          uncertain,
        });
      } catch (persistenceError) {
        console.error('Email outcome persistence failed:', persistenceError.cause?.message || persistenceError.message);
        return jsonError(503, 'send_persistence_failed', 'The provider outcome could not be saved. Do not retry this message automatically.', {
          deliveryStatus: 'unknown',
        });
      }
      console.error(`${provider} send error:`, providerError.message);
      return providerErrorResponse(provider, providerError);
    }

    const acceptedAt = new Date().toISOString();
    let messageRecord;
    try {
      messageRecord = await finishDurableMessage({
        accountId: auth.membership.account_id,
        messageRecordId,
        attemptId: claim.attemptId,
        outcome: {
          status: 'provider_accepted',
          provider: outcome.provider,
          provider_message_id: outcome.messageId,
          provider_accepted_at: acceptedAt,
          sent_at: acceptedAt,
          sent_by: auth.user.id,
          error: null,
        },
      });
      if (claim.claimed && !messageRecord) throw new SendPersistenceError('The claimed email record could not be finalized.');
    } catch (persistenceError) {
      console.error('Email acceptance persistence failed:', persistenceError.cause?.message || persistenceError.message);
      try {
        await finishDurableMessage({
          accountId: auth.membership.account_id,
          messageRecordId,
          attemptId: claim.attemptId,
          outcome: {
            status: 'delivery_uncertain',
            provider: outcome.provider,
            error: 'The provider accepted the email, but that result could not be persisted. Do not retry automatically.',
          },
        });
      } catch (uncertainError) {
        console.error('Could not mark delivery uncertain:', uncertainError.cause?.message || uncertainError.message);
      }
      return jsonError(503, 'delivery_uncertain', 'The provider accepted the email, but FluxOne could not save that result. Do not retry it automatically.', {
        providerAccepted: true,
        deliveryUncertain: true,
      });
    }

    return NextResponse.json({ success: true, ...outcome, messageRecord });
  } catch (error) {
    console.error('Email send error:', error.cause?.message || error.message);
    if (error instanceof SendPersistenceError) {
      return jsonError(503, 'send_persistence_failed', 'The durable email record could not be updated. No provider request was sent.');
    }
    return jsonError(502, 'provider_error', 'Failed to send email');
  }
}
