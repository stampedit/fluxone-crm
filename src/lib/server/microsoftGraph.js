import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export const MICROSOFT_SCOPES = [
  'offline_access',
  'https://graph.microsoft.com/User.Read',
  'https://graph.microsoft.com/Mail.Send',
];
export const MICROSOFT_MAIL_READ_SCOPE = 'https://graph.microsoft.com/Mail.Read';
export const requestedMicrosoftScopes = () => (
  process.env.MICROSOFT_ENABLE_MAIL_READ === 'true'
    ? [...MICROSOFT_SCOPES, MICROSOFT_MAIL_READ_SCOPE]
    : MICROSOFT_SCOPES
);

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

export class MicrosoftGraphError extends Error {
  constructor(message, code = 'microsoft_graph_error', details = {}) {
    super(message);
    this.name = 'MicrosoftGraphError';
    this.code = code;
    this.status = details.status;
    this.graphCode = details.graphCode;
  }
}

const missingEnv = (config) => Object.entries(config).filter(([, value]) => !value).map(([key]) => key);

export function getMicrosoftConfig() {
  const config = {
    clientId: process.env.MICROSOFT_CLIENT_ID,
    clientSecret: process.env.MICROSOFT_CLIENT_SECRET,
    tenantId: process.env.MICROSOFT_TENANT_ID,
    redirectUri: process.env.MICROSOFT_REDIRECT_URI,
    tokenKey: process.env.MAILBOX_TOKEN_ENCRYPTION_KEY || process.env.MICROSOFT_TOKEN_ENCRYPTION_KEY,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  config.missing = missingEnv({
    MICROSOFT_CLIENT_ID: config.clientId,
    MICROSOFT_CLIENT_SECRET: config.clientSecret,
    MICROSOFT_TENANT_ID: config.tenantId,
    MICROSOFT_REDIRECT_URI: config.redirectUri,
    MAILBOX_TOKEN_ENCRYPTION_KEY: config.tokenKey,
    NEXT_PUBLIC_SUPABASE_URL: config.supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: config.supabaseServiceKey,
  });
  config.configured = config.missing.length === 0;
  return config;
}

export function getTokenEncryptionKey(config = getMicrosoftConfig()) {
  const value = config.tokenKey;
  if (!value) throw new MicrosoftGraphError('Microsoft token encryption is not configured.', 'not_configured');
  if (/^[a-f0-9]{64}$/i.test(value)) return Buffer.from(value, 'hex');
  const base64 = Buffer.from(value, 'base64');
  if (base64.length === 32 && base64.toString('base64').replace(/=+$/, '') === value.replace(/=+$/, '')) return base64;
  if (Buffer.byteLength(value, 'utf8') === 32) return Buffer.from(value, 'utf8');
  throw new MicrosoftGraphError('MAILBOX_TOKEN_ENCRYPTION_KEY must be 32 bytes as base64, hex, or raw text.', 'invalid_configuration');
}

export function encryptSecret(value, key = getTokenEncryptionKey()) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), encrypted.toString('base64url')].join('.');
}

export function decryptSecret(payload, key = getTokenEncryptionKey()) {
  const [version, iv, tag, encrypted] = String(payload || '').split('.');
  if (version !== 'v1' || !iv || !tag || !encrypted) throw new MicrosoftGraphError('Stored mailbox token cannot be decoded.', 'token_decode_failed');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64url')), decipher.final()]).toString('utf8');
}

const sign = (value, key) => crypto.createHmac('sha256', key).update(value).digest('base64url');

export function createOAuthState(payload, key = getTokenEncryptionKey()) {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${raw}.${sign(raw, key)}`;
}

export function parseOAuthState(cookieValue, key = getTokenEncryptionKey()) {
  const [raw, signature] = String(cookieValue || '').split('.');
  if (!raw || !signature) throw new MicrosoftGraphError('Microsoft sign-in state is missing.', 'invalid_state');
  const expected = sign(raw, key);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new MicrosoftGraphError('Microsoft sign-in state is invalid.', 'invalid_state');
  }
  const payload = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  if (!payload.expiresAt || Date.now() > payload.expiresAt) throw new MicrosoftGraphError('Microsoft sign-in state expired.', 'invalid_state');
  return payload;
}

export function createPkceVerifier() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

const jwtPayload = (token) => {
  const payload = String(token || '').split('.')[1];
  if (!payload) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};

export function assertExpectedMicrosoftTenant(tokenResponse, config = getMicrosoftConfig()) {
  const tenantClaims = [tokenResponse?.id_token, tokenResponse?.access_token]
    .map(jwtPayload)
    .map((payload) => payload?.tid)
    .filter(Boolean);
  if (!tenantClaims.length || tenantClaims.some((tenant) => tenant.toLowerCase() !== String(config.tenantId).toLowerCase())) {
    throw new MicrosoftGraphError('The signed-in Microsoft tenant does not match the configured FluxOne tenant.', 'unexpected_tenant');
  }
}

export function microsoftScopesInclude(grantedScopes, requiredScope) {
  const required = String(requiredScope || '').split('/').pop().toLowerCase();
  return String(grantedScopes || '')
    .split(/\s+/)
    .filter(Boolean)
    .some((scope) => scope.split('/').pop().toLowerCase() === required);
}

export function assertRequiredMicrosoftScopes(grantedScopes, { requireMailRead = process.env.MICROSOFT_ENABLE_MAIL_READ === 'true' } = {}) {
  const required = ['User.Read', 'Mail.Send', ...(requireMailRead ? ['Mail.Read'] : [])];
  const missing = required.filter((scope) => !microsoftScopesInclude(grantedScopes, scope));
  if (missing.length) {
    throw new MicrosoftGraphError(`Microsoft consent did not include the required delegated permission${missing.length === 1 ? '' : 's'}: ${missing.join(', ')}.`, 'missing_granted_scopes', { missing });
  }
}

export function buildMicrosoftAuthorizationUrl({ state, codeChallenge }, config = getMicrosoftConfig()) {
  const url = new URL(`https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/authorize`);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('response_mode', 'query');
  url.searchParams.set('scope', requestedMicrosoftScopes().join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export function microsoftOAuthCookie(value, secure = process.env.NODE_ENV === 'production') {
  return `fluxone_ms_oauth=${encodeURIComponent(value)}; Path=/api/integrations/microsoft/callback; HttpOnly; SameSite=Lax; Max-Age=600${secure ? '; Secure' : ''}`;
}

export function clearMicrosoftOAuthCookie(secure = process.env.NODE_ENV === 'production') {
  return `fluxone_ms_oauth=; Path=/api/integrations/microsoft/callback; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

export function getServiceSupabase(config = getMicrosoftConfig()) {
  if (!config.supabaseUrl || !config.supabaseServiceKey) {
    throw new MicrosoftGraphError('Server Supabase access is not configured.', 'not_configured');
  }
  return createClient(config.supabaseUrl, config.supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

async function microsoftTokenRequest(params, config) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    ...params,
  });
  const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(config.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new MicrosoftGraphError(data.error_description || data.error || 'Microsoft token request failed.', 'token_request_failed');
  }
  return data;
}

export const exchangeMicrosoftCode = ({ code, verifier }, config = getMicrosoftConfig()) =>
  microsoftTokenRequest({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    scope: requestedMicrosoftScopes().join(' '),
  }, config);

export const refreshMicrosoftToken = (refreshToken, config = getMicrosoftConfig()) =>
  microsoftTokenRequest({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    scope: requestedMicrosoftScopes().join(' '),
  }, config);

export async function graphFetch(path, { accessToken, method = 'GET', body } = {}) {
  const response = await fetch(`${GRAPH_BASE}${path}`, {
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
    throw new MicrosoftGraphError(
      data.error?.message || `Microsoft Graph request failed (${response.status}).`,
      'graph_request_failed',
      { status: response.status, graphCode: data.error?.code }
    );
  }
  if (response.status === 202) return null;
  return response.json().catch(() => null);
}

export async function getValidMicrosoftConnection(accountId, config = getMicrosoftConfig()) {
  const service = getServiceSupabase(config);
  const { data: connection, error } = await service
    .from('mailbox_connections')
    .select('*')
    .eq('account_id', accountId)
    .eq('provider', 'microsoft')
    .eq('status', 'connected')
    .maybeSingle();
  if (error) throw new MicrosoftGraphError('Could not load the mailbox connection.', 'mailbox_unavailable');
  if (!connection) throw new MicrosoftGraphError('Microsoft 365 is not connected.', 'mailbox_disconnected');

  const key = getTokenEncryptionKey(config);
  let accessToken = decryptSecret(connection.access_token_encrypted, key);
  const refreshToken = decryptSecret(connection.refresh_token_encrypted, key);
  const expiresAt = connection.access_token_expires_at ? new Date(connection.access_token_expires_at).getTime() : 0;

  if (expiresAt - 120000 > Date.now()) {
    return { connection, accessToken };
  }

  try {
    const refreshed = await refreshMicrosoftToken(refreshToken, config);
    accessToken = refreshed.access_token;
    const nextRefreshToken = refreshed.refresh_token || refreshToken;
    const nextExpiresAt = new Date(Date.now() + (Number(refreshed.expires_in || 3600) * 1000)).toISOString();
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
      .update({ status: 'expired', last_error: 'Microsoft authorization expired. Reconnect the mailbox.', updated_at: new Date().toISOString() })
      .eq('id', connection.id);
    throw error instanceof MicrosoftGraphError ? error : new MicrosoftGraphError('Microsoft authorization expired. Reconnect the mailbox.', 'token_refresh_failed');
  }
}

export function graphMessagePayload({ to, subject, body, html, attachments = [], inReplyTo = '' }) {
  return {
    message: {
      subject,
      body: {
        contentType: html ? 'HTML' : 'Text',
        content: html || body,
      },
      toRecipients: [{ emailAddress: { address: to } }],
      attachments: attachments.map((attachment) => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: attachment.filename,
        contentType: attachment.contentType,
        contentBytes: attachment.content.toString('base64'),
      })),
      ...(inReplyTo ? {
        singleValueExtendedProperties: [
          { id: 'String 0x1039', value: String(inReplyTo).replace(/[\r\n]/g, '').slice(0, 500) },
          { id: 'String 0x1042', value: String(inReplyTo).replace(/[\r\n]/g, '').slice(0, 500) },
        ],
      } : {}),
    },
    saveToSentItems: true,
  };
}
