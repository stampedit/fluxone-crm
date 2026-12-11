import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import sanitizeHtml from 'sanitize-html';
import { requireMember } from '@/lib/server/auth';
import { validateAttachments, AttachmentValidationError } from '@/lib/server/attachmentValidation';
import { MAX_SEND_EMAIL_REQUEST_BYTES } from '@/lib/attachments';

const EMAIL_PATTERN = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 30;

const rateBuckets = globalThis.__fluxoneEmailRateBuckets || new Map();
globalThis.__fluxoneEmailRateBuckets = rateBuckets;

const jsonError = (status, code, message) => NextResponse.json({ error: message, code }, { status });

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

// Legacy SMTP sender, disabled unless LEGACY_SMTP_ENABLED=true. Microsoft Graph
// OAuth is the preferred provider; this path exists only for verified legacy use.
export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;

  if (!checkRateLimit(auth.membership.account_id)) {
    return jsonError(429, 'rate_limited', 'Too many email send requests. Wait before trying again.');
  }

  if (process.env.LEGACY_SMTP_ENABLED !== 'true') {
    return jsonError(503, 'sending_disabled', 'Server email sending is disabled.');
  }

  const { payload, error: parseError } = await readLimitedJson(request);
  if (parseError) return parseError;

  try {
    const { to, subject, body, fromName, html, attachments = [] } = payload || {};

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

    let nodemailerAttachments;
    try {
      nodemailerAttachments = validateAttachments(attachments);
    } catch (validationError) {
      if (validationError instanceof AttachmentValidationError) {
        return jsonError(422, 'invalid_attachment', validationError.message);
      }
      throw validationError;
    }

    const smtpHost = process.env.SMTP_HOST || 'smtp.office365.com';
    const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;

    if (!smtpUser || !smtpPass) {
      return jsonError(503, 'not_configured', 'Email sending is not configured.');
    }

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      requireTLS: smtpPort !== 465,
      auth: { user: smtpUser, pass: smtpPass },
    });

    const displayName = String(fromName || 'Minor Cleaning Service').replace(/["\r\n<>]/g, '').slice(0, 100);
    const cleanHtml = html ? sanitizeMessageHtml(html) : undefined;
    const info = await transporter.sendMail({
      from: `"${displayName}" <${smtpUser}>`,
      to,
      subject,
      text: body,
      ...(cleanHtml ? { html: cleanHtml } : {}),
      replyTo: smtpUser,
      attachments: nodemailerAttachments,
    });

    return NextResponse.json({
      success: true,
      messageId: info.messageId,
      attachmentCount: nodemailerAttachments.length,
      message: 'Email accepted by the configured email provider',
    });
  } catch (error) {
    console.error('Email send error:', error.message);
    return jsonError(502, 'provider_error', 'Failed to send email');
  }
}
