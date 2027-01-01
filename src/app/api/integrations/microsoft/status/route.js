import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { getMicrosoftConfig, getServiceSupabase, requestedMicrosoftScopes } from '@/lib/server/microsoftGraph';

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  const config = getMicrosoftConfig();
  const base = {
    configured: config.configured,
    missing: config.missing,
    connected: false,
    status: 'disconnected',
    email: null,
    displayName: null,
    expiresAt: null,
    scopes: requestedMicrosoftScopes(),
    mailReadEnabled: requestedMicrosoftScopes().includes('https://graph.microsoft.com/Mail.Read'),
    lastSyncAt: null,
    legacyEnabled: process.env.LEGACY_SMTP_ENABLED === 'true',
  };
  if (!config.configured) return NextResponse.json(base);

  try {
    const service = getServiceSupabase(config);
    const { data, error } = await service
      .from('mailbox_connections')
      .select('email,display_name,status,access_token_expires_at,scopes,last_sync_at,last_error,is_primary')
      .eq('account_id', auth.membership.account_id)
      .eq('provider', 'microsoft')
      .maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json(base);
    return NextResponse.json({
      ...base,
      connected: data.status === 'connected',
      status: data.status,
      email: data.email,
      displayName: data.display_name,
      expiresAt: data.access_token_expires_at,
      scopes: data.scopes || [],
      lastSyncAt: data.last_sync_at,
      isPrimary: Boolean(data.is_primary),
      error: data.status === 'error' || data.status === 'expired' ? 'Mailbox authorization needs attention.' : null,
    });
  } catch {
    return NextResponse.json({ ...base, status: 'error', error: 'Could not load mailbox status.' }, { status: 503 });
  }
}
