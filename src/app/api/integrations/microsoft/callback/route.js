import { NextResponse } from 'next/server';
import {
  assertExpectedMicrosoftTenant,
  assertRequiredMicrosoftScopes,
  clearMicrosoftOAuthCookie,
  encryptSecret,
  exchangeMicrosoftCode,
  getMicrosoftConfig,
  getServiceSupabase,
  getTokenEncryptionKey,
  graphFetch,
  parseOAuthState,
} from '@/lib/server/microsoftGraph';
import { hasOtherPrimaryMailbox } from '@/lib/server/mailboxProviders';

const finish = (request, params) => {
  const url = new URL('/integrations', request.url);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = NextResponse.redirect(url);
  response.headers.set('set-cookie', clearMicrosoftOAuthCookie());
  return response;
};

const cookieValue = (request, name) => {
  const prefix = `${name}=`;
  const item = (request.headers.get('cookie') || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : null;
};

export async function GET(request) {
  const url = new URL(request.url);
  if (url.searchParams.get('error')) return finish(request, { microsoft: 'error', reason: 'authorization_denied' });

  try {
    const config = getMicrosoftConfig();
    if (!config.configured) return finish(request, { microsoft: 'error', reason: 'not_configured' });

    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state) return finish(request, { microsoft: 'error', reason: 'missing_callback_parameters' });

    const signedState = cookieValue(request, 'fluxone_ms_oauth');
    const payload = parseOAuthState(signedState, getTokenEncryptionKey(config));
    if (payload.state !== state) return finish(request, { microsoft: 'error', reason: 'invalid_state' });

    const token = await exchangeMicrosoftCode({ code, verifier: payload.verifier }, config);
    if (!token.access_token || !token.refresh_token) return finish(request, { microsoft: 'error', reason: 'incomplete_token_response' });
    try {
      assertExpectedMicrosoftTenant(token, config);
      assertRequiredMicrosoftScopes(token.scope);
    } catch (scopeError) {
      return finish(request, { microsoft: 'error', reason: scopeError.code === 'missing_granted_scopes' ? 'missing_granted_scopes' : 'unexpected_tenant' });
    }

    const profile = await graphFetch('/me', { accessToken: token.access_token });
    const email = (profile?.mail || profile?.userPrincipalName || '').toLowerCase();
    if (!email) return finish(request, { microsoft: 'error', reason: 'mailbox_identity_unavailable' });
    const allowedMailbox = String(process.env.MICROSOFT_ALLOWED_MAILBOX || '').trim().toLowerCase();
    if (allowedMailbox && email !== allowedMailbox) return finish(request, { microsoft: 'error', reason: 'unauthorized_mailbox' });

    const service = getServiceSupabase(config);
    const { data: membership, error: membershipError } = await service
      .from('account_members')
      .select('role,status')
      .eq('account_id', payload.accountId)
      .eq('user_id', payload.userId)
      .eq('role', 'admin')
      .eq('status', 'active')
      .maybeSingle();
    if (membershipError || !membership) return finish(request, { microsoft: 'error', reason: 'workspace_access_changed' });

    const key = getTokenEncryptionKey(config);
    const { data: existing } = await service
      .from('mailbox_connections')
      .select('id,is_primary')
      .eq('account_id', payload.accountId)
      .eq('provider', 'microsoft')
      .maybeSingle();
    const otherPrimary = await hasOtherPrimaryMailbox(service, { accountId: payload.accountId, provider: 'microsoft' });
    const expiresAt = new Date(Date.now() + Number(token.expires_in || 3600) * 1000).toISOString();
    const { error: upsertError } = await service
      .from('mailbox_connections')
      .upsert({
        account_id: payload.accountId,
        provider: 'microsoft',
        email,
        display_name: profile.displayName || email,
        microsoft_user_id: profile.id || null,
        tenant_id: config.tenantId,
        access_token_encrypted: encryptSecret(token.access_token, key),
        refresh_token_encrypted: encryptSecret(token.refresh_token, key),
        access_token_expires_at: expiresAt,
        scopes: String(token.scope || '').split(/\s+/).filter(Boolean),
        status: 'connected',
        connected_by: payload.userId,
        is_primary: Boolean(existing?.is_primary) || !otherPrimary,
        last_error: null,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'account_id,provider' });
    if (upsertError) return finish(request, { microsoft: 'error', reason: 'connection_save_failed' });

    return finish(request, { microsoft: 'connected' });
  } catch (error) {
    console.error('Microsoft OAuth callback failed:', error.message);
    return finish(request, { microsoft: 'error', reason: 'connection_failed' });
  }
}
