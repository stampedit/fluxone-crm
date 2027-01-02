import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { MAX_SEND_EMAIL_REQUEST_BYTES } from '@/lib/attachments';
import { sendApprovedMessage, OutreachSendError } from '@/lib/server/outreachSend';

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 30;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const rateBuckets = globalThis.__fluxoneEmailRateBuckets || new Map();
globalThis.__fluxoneEmailRateBuckets = rateBuckets;

const jsonError = (status, code, message, extra = {}) => NextResponse.json({ error: message, code, ...extra }, { status });

function checkRateLimit(accountId) {
  const now = Date.now();
  const bucket = rateBuckets.get(accountId) || [];
  const recent = bucket.filter((timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX) return false;
  recent.push(now);
  rateBuckets.set(accountId, recent);
  return true;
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

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  if (!checkRateLimit(auth.membership.account_id)) {
    return jsonError(429, 'rate_limited', 'Too many email send requests. Wait before trying again.');
  }

  const { payload, error: parseError } = await readLimitedJson(request);
  if (parseError) return parseError;

  const messageRecordId = payload?.messageRecordId;
  if (!UUID_PATTERN.test(String(messageRecordId || ''))) {
    return jsonError(400, 'durable_record_required', 'A valid durable, approved message record is required before sending.');
  }

  try {
    const result = await sendApprovedMessage({
      accountId: auth.membership.account_id,
      userId: auth.user.id,
      messageRecordId,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof OutreachSendError) {
      return jsonError(error.status, error.code, error.message, error.extra || {});
    }
    console.error('Email send error:', error.cause?.message || error.message);
    return jsonError(502, 'provider_error', 'Failed to send email');
  }
}
