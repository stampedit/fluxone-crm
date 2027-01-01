import { createClient } from '@supabase/supabase-js';
import {
  createOAuthState,
  createPkceVerifier,
  decryptSecret,
  encryptSecret,
  getTokenEncryptionKey,
  parseOAuthState,
} from '@/lib/server/microsoftGraph';

export const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GMAIL_IDENTITY_SCOPES = ['openid', 'email', 'profile'];
export const requestedGmailScopes = () => [
  ...GMAIL_IDENTITY_SCOPES,
  GMAIL_SEND_SCOPE,
  ...(process.env.GMAIL_ENABLE_REPLY_SYNC === 'true' ? [GMAIL_READONLY_SCOPE] : []),
];

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';

export class GmailError extends Error {
  constructor(message, code = 'gmail_error', details = {}) {
    super(message);
    this.name = 'GmailError';
    this.code = code;
    this.status = details.status;
    this.googleCode = details.googleCode;
  }
}

const missingEnv = (values) => Object.entries(values).filter(([, value]) => !value).map(([key]) => key);

export function getGmailConfig() {
  const config = {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: process.env.GOOGLE_REDIRECT_URI,
    tokenKey: process.env.MAILBOX_TOKEN_ENCRYPTION_KEY || process.env.MICROSOFT_TOKEN_ENCRYPTION_KEY,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  config.missing = missingEnv({
    GOOGLE_CLIENT_ID: config.clientId,
    GOOGLE_CLIENT_SECRET: config.clientSecret,
    GOOGLE_REDIRECT_URI: config.redirectUri,
    MAILBOX_TOKEN_ENCRYPTION_KEY: config.tokenKey,
    NEXT_PUBLIC_SUPABASE_URL: config.supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: config.supabaseServiceKey,
  });
  config.configured = config.missing.length === 0;
  return config;
}

export function buildGmailAuthorizationUrl({ state, codeChallenge }, config = getGmailConfig()) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('scope', requestedGmailScopes().join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('include_granted_scopes', 'false');
  url.searchParams.set('prompt', 'consent select_account');
  return url.toString();
}

export function gmailOAuthCookie(value, secure = process.env.NODE_ENV === 'production') {
  return `fluxone_google_oauth=${encodeURIComponent(value)}; Path=/api/integrations/gmail/callback; HttpOnly; SameSite=Lax; Max-Age=600${secure ? '; Secure' : ''}`;
}

export function clearGmailOAuthCookie(secure = process.env.NODE_ENV === 'production') {
  return `fluxone_google_oauth=; Path=/api/integrations/gmail/callback; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

export { createOAuthState, createPkceVerifier, decryptSecret, encryptSecret, getTokenEncryptionKey, parseOAuthState };

async function googleTokenRequest(params, config) {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      ...params,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new GmailError(data.error_description || data.error || 'Google token request failed.', 'token_request_failed', { status: response.status, googleCode: data.error });
  }
  return data;
}

export const exchangeGmailCode = ({ code, verifier }, config = getGmailConfig()) =>
  googleTokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier }, config);

export const refreshGmailToken = (refreshToken, config = getGmailConfig()) =>
  googleTokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, config);

export async function gmailFetch(path, { accessToken, method = 'GET', body } = {}) {
  const response = await fetch(`${GMAIL_API_BASE}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new GmailError(
      data.error?.message || `Gmail API request failed (${response.status}).`,
      'gmail_request_failed',
      { status: response.status, googleCode: data.error?.status || data.error?.code }
    );
  }
  if (response.status === 204) return null;
  return response.json().catch(() => null);
}

export async function getGoogleProfile(accessToken) {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new GmailError('Could not verify the authorized Google account identity.', 'identity_unavailable', { status: response.status });
  return data;
}

const GOOGLE_SCOPE_ALIASES = {
  email: ['https://www.googleapis.com/auth/userinfo.email'],
  profile: ['https://www.googleapis.com/auth/userinfo.profile'],
};

export function assertRequiredGmailScopes(grantedScopes, { requireReplySync = process.env.GMAIL_ENABLE_REPLY_SYNC === 'true' } = {}) {
  const granted = new Set(String(grantedScopes || '').split(/\s+/).filter(Boolean));
  const required = [...GMAIL_IDENTITY_SCOPES, GMAIL_SEND_SCOPE, ...(requireReplySync ? [GMAIL_READONLY_SCOPE] : [])];
  const hasScope = (scope) => granted.has(scope) || (GOOGLE_SCOPE_ALIASES[scope] || []).some((alias) => granted.has(alias));
  const missing = required.filter((scope) => !hasScope(scope));
  if (missing.length) {
    throw new GmailError(`Google consent did not include the required Gmail permission${missing.length === 1 ? '' : 's'}.`, 'missing_granted_scopes', { missing });
  }
}

export function getGmailServiceSupabase(config = getGmailConfig()) {
  if (!config.supabaseUrl || !config.supabaseServiceKey) {
    throw new GmailError('Server Supabase access is not configured.', 'not_configured');
  }
  return createClient(config.supabaseUrl, config.supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function getValidGmailConnection(accountId, config = getGmailConfig()) {
  const service = getGmailServiceSupabase(config);
  const { data: connection, error } = await service
    .from('mailbox_connections')
    .select('*')
    .eq('account_id', accountId)
    .eq('provider', 'gmail')
    .eq('status', 'connected')
    .maybeSingle();
  if (error) throw new GmailError('Could not load the Gmail mailbox connection.', 'mailbox_unavailable');
  if (!connection) throw new GmailError('Gmail is not connected.', 'mailbox_disconnected');

  const key = getTokenEncryptionKey(config);
  let accessToken = decryptSecret(connection.access_token_encrypted, key);
  const refreshToken = decryptSecret(connection.refresh_token_encrypted, key);
  const expiresAt = connection.access_token_expires_at ? new Date(connection.access_token_expires_at).getTime() : 0;
  if (expiresAt - 120000 > Date.now()) return { connection, accessToken };

  try {
    const refreshed = await refreshGmailToken(refreshToken, config);
    accessToken = refreshed.access_token;
    if (!accessToken) throw new GmailError('Google returned no access token during refresh.', 'token_refresh_failed');
    const nextRefreshToken = refreshed.refresh_token || refreshToken;
    const nextExpiresAt = new Date(Date.now() + Number(refreshed.expires_in || 3600) * 1000).toISOString();
    const { error: updateError } = await service
      .from('mailbox_connections')
      .update({
        access_token_encrypted: encryptSecret(accessToken, key),
        refresh_token_encrypted: encryptSecret(nextRefreshToken, key),
        access_token_expires_at: nextExpiresAt,
        scopes: String(refreshed.scope || connection.scopes?.join(' ') || '').split(/\s+/).filter(Boolean),
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', connection.id);
    if (updateError) throw updateError;
    return { connection: { ...connection, access_token_expires_at: nextExpiresAt }, accessToken };
  } catch (error) {
    await service
      .from('mailbox_connections')
      .update({ status: 'expired', last_error: 'Google authorization expired or was revoked. Reconnect the Gmail mailbox.', updated_at: new Date().toISOString() })
      .eq('id', connection.id);
    throw error instanceof GmailError ? error : new GmailError('Google authorization expired or was revoked. Reconnect the Gmail mailbox.', 'token_refresh_failed');
  }
}

const base64url = (value) => Buffer.from(value, 'utf8').toString('base64url');
const encodeHeader = (value) => {
  const clean = String(value || '').replace(/[\r\n]+/g, ' ');
  return /[^\x20-\x7e]/.test(clean)
    ? `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`
    : clean;
};
const encodeBodyBase64 = (value) => Buffer.from(String(value || ''), 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();
const normalizeAddress = (value) => String(value || '').replace(/[\r\n<>"]/g, '').trim();

export function buildGmailMimeMessage({ from, to, subject, body, html, attachments = [], inReplyTo = '' }) {
  const boundary = `fluxone_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  const alternativeBoundary = `${boundary}_alt`;
  const replyToHeader = String(inReplyTo || '').replace(/[\r\n]/g, '').slice(0, 240);
  const lines = [
    `From: ${normalizeAddress(from)}`,
    `To: ${normalizeAddress(to)}`,
    `Subject: ${encodeHeader(subject)}`,
    ...(replyToHeader ? [
      `In-Reply-To: ${replyToHeader}`,
      `References: ${replyToHeader}`,
    ] : []),
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
  ];

  const textPart = [
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBodyBase64(body),
  ].join('\r\n');
  const htmlPart = html ? [
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBodyBase64(html),
  ].join('\r\n') : null;

  if (htmlPart) {
    lines.push(
      `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`,
      '',
      `--${alternativeBoundary}`,
      textPart,
      `--${alternativeBoundary}`,
      htmlPart,
      `--${alternativeBoundary}--`
    );
  } else {
    lines.push(textPart);
  }

  for (const attachment of attachments) {
    const filename = String(attachment.filename || 'attachment').replace(/[\r\n"]/g, '');
    const encodedContent = Buffer.isBuffer(attachment.content) ? attachment.content.toString('base64') : String(attachment.content || '');
    lines.push(`--${boundary}`, [
      `Content-Type: ${attachment.contentType}; name="${filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${filename}"`,
      '',
      encodedContent.replace(/.{1,76}/g, '$&\r\n').trimEnd(),
    ].join('\r\n'));
  }
  lines.push(`--${boundary}--`, '');
  return lines.join('\r\n');
}

export function gmailSendPayload(message) {
  const payload = { raw: base64url(buildGmailMimeMessage(message)) };
  if (message.threadId) payload.threadId = String(message.threadId).replace(/[\r\n]/g, '').slice(0, 240);
  return payload;
}

export async function markGmailConnectionRevoked(accountId, connectionId) {
  const service = getGmailServiceSupabase();
  await service
    .from('mailbox_connections')
    .update({ status: 'expired', last_error: 'Google rejected the mailbox authorization. Reconnect the Gmail mailbox.', updated_at: new Date().toISOString() })
    .eq('account_id', accountId)
    .eq('id', connectionId);
}
