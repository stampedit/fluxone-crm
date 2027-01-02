import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { getGmailServiceSupabase } from '@/lib/server/gmail';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;

  try {
    const service = getGmailServiceSupabase();
    const { error } = await service
      .from('mailbox_connections')
      .delete()
      .eq('account_id', auth.membership.account_id)
      .eq('provider', 'gmail');
    if (error) throw error;
  } catch {
    return NextResponse.json({ error: 'Could not disconnect the Gmail mailbox.', code: 'disconnect_failed' }, { status: 500 });
  }

  return NextResponse.json({ success: true, message: 'Gmail disconnected. Remove FluxOne access in Google Account permissions if you also want to revoke Google-side access.' });
}
