import { NextResponse } from 'next/server';
import {
  assertRequiredGmailScopes,
  clearGmailOAuthCookie,
  decryptSecret,
  encryptSecret,
  exchangeGmailCode,
  getGmailConfig,
  getGmailServiceSupabase,
  getGoogleProfile,
  getTokenEncryptionKey,
  parseOAuthState,
} from '@/lib/server/gmail';
import { hasOtherPrimaryMailbox } from '@/lib/server/mailboxProviders';

const finish = (request, params) => {
  const url = new URL('/integrations', request.url);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = NextResponse.redirect(url);
  response.headers.set('set-cookie', clearGmailOAuthCookie());
  return response;
};

const cookieValue = (request, name) => {
  const prefix = `${name}=`;
  const item = (request.headers.get('cookie') || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : null;
};

export async function GET(request) {
  const url = new URL(request.url);
  if (url.searchParams.get('error')) return finish(request, { gmail: 'error', reason: 'authorization_denied' });

  try {
    const config = getGmailConfig();
    if (!config.configured) return finish(request, { gmail: 'error', reason: 'not_configured' });

    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state) return finish(request, { gmail: 'error', reason: 'missing_callback_parameters' });

    const signedState = cookieValue(request, 'fluxone_google_oauth');
    const payload = parseOAuthState(signedState, getTokenEncryptionKey(config));
    if (payload.state !== state) return finish(request, { gmail: 'error', reason: 'invalid_state' });

    const token = await exchangeGmailCode({ code, verifier: payload.verifier }, config);
    if (!token.access_token) return finish(request, { gmail: 'error', reason: 'incomplete_token_response' });
    try {
      assertRequiredGmailScopes(token.scope);
    } catch {
      return finish(request, { gmail: 'error', reason: 'missing_granted_scopes' });
    }

    const profile = await getGoogleProfile(token.access_token);
    const email = String(profile?.email || '').toLowerCase();
    if (!email || profile.email_verified === false) return finish(request, { gmail: 'error', reason: 'mailbox_identity_unavailable' });
    const allowedMailbox = String(process.env.GOOGLE_ALLOWED_MAILBOX || '').trim().toLowerCase();
    if (allowedMailbox && email !== allowedMailbox) return finish(request, { gmail: 'error', reason: 'unauthorized_mailbox' });

    const service = getGmailServiceSupabase(config);
    const { data: membership, error: membershipError } = await service
      .from('account_members')
      .select('role,status')
      .eq('account_id', payload.accountId)
      .eq('user_id', payload.userId)
      .eq('role', 'admin')
      .eq('status', 'active')
      .maybeSingle();
    if (membershipError || !membership) return finish(request, { gmail: 'error', reason: 'workspace_access_changed' });

    const key = getTokenEncryptionKey(config);
    let refreshToken = token.refresh_token || null;
    let existingPrimary = false;
    const { data: existing } = await service
      .from('mailbox_connections')
      .select('id,refresh_token_encrypted,is_primary')
      .eq('account_id', payload.accountId)
      .eq('provider', 'gmail')
      .maybeSingle();
    if (!refreshToken && existing?.refresh_token_encrypted) {
      refreshToken = decryptSecret(existing.refresh_token_encrypted, key);
    }
    existingPrimary = Boolean(existing?.is_primary);
    if (!refreshToken) return finish(request, { gmail: 'error', reason: 'refresh_token_unavailable' });

    const otherPrimary = await hasOtherPrimaryMailbox(service, { accountId: payload.accountId, provider: 'gmail' });
    const expiresAt = new Date(Date.now() + Number(token.expires_in || 3600) * 1000).toISOString();
    const { error: upsertError } = await service
      .from('mailbox_connections')
      .upsert({
        account_id: payload.accountId,
        provider: 'gmail',
        email,
        display_name: profile.name || email,
        microsoft_user_id: profile.id || null,
        tenant_id: 'google',
        access_token_encrypted: encryptSecret(token.access_token, key),
        refresh_token_encrypted: encryptSecret(refreshToken, key),
        access_token_expires_at: expiresAt,
        scopes: String(token.scope || '').split(/\s+/).filter(Boolean),
        status: 'connected',
        connected_by: payload.userId,
        is_primary: existingPrimary || !otherPrimary,
        last_error: null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'account_id,provider' });
    if (upsertError) return finish(request, { gmail: 'error', reason: 'connection_save_failed' });

    return finish(request, { gmail: 'connected' });
  } catch (error) {
    console.error('Gmail OAuth callback failed:', error.message);
    return finish(request, { gmail: 'error', reason: 'connection_failed' });
  }
}
