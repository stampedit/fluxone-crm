import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { getSelectedMailboxConnection, listMailboxConnections } from '@/lib/server/mailboxProviders';

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  try {
    const providers = await listMailboxConnections(auth.membership.account_id);
    let selected = null;
    let selectionError = null;
    try {
      selected = await getSelectedMailboxConnection(auth.membership.account_id);
    } catch (error) {
      selectionError = error.message;
    }
    return NextResponse.json({
      connected: Boolean(selected),
      provider: selected?.provider || null,
      email: selected?.email || null,
      displayName: selected?.display_name || null,
      status: selected?.status || 'disconnected',
      isPrimary: Boolean(selected?.is_primary),
      expiresAt: selected?.access_token_expires_at || null,
      lastSyncAt: selected?.last_sync_at || null,
      selectionError,
      providers,
      legacyEnabled: process.env.LEGACY_SMTP_ENABLED === 'true',
    });
  } catch {
    return NextResponse.json({ connected: false, status: 'error', error: 'Could not load mailbox status.' }, { status: 503 });
  }
}
