import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { getServiceSupabase } from '@/lib/server/microsoftGraph';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;

  try {
    const service = getServiceSupabase();
    const { error } = await service
      .from('mailbox_connections')
      .delete()
      .eq('account_id', auth.membership.account_id)
      .eq('provider', 'microsoft');
    if (error) throw error;
  } catch {
    return NextResponse.json({ error: 'Could not disconnect the mailbox.', code: 'disconnect_failed' }, { status: 500 });
  }

  return NextResponse.json({ success: true, message: 'Microsoft mailbox disconnected. Remove FluxOne consent in Microsoft Entra if you also want to revoke Microsoft-side access.' });
}
