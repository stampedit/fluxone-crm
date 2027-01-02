import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { getServiceSupabase } from '@/lib/server/microsoftGraph';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;

  const body = await request.json().catch(() => ({}));
  const provider = String(body?.provider || '');
  if (!['gmail', 'microsoft'].includes(provider)) {
    return NextResponse.json({ error: 'Unsupported mailbox provider.', code: 'unsupported_provider' }, { status: 400 });
  }

  try {
    const { error } = await getServiceSupabase().rpc('set_primary_mailbox_provider', {
      p_account_id: auth.membership.account_id,
      p_provider: provider,
    });
    if (error) throw error;
    return NextResponse.json({ success: true, provider });
  } catch {
    return NextResponse.json({ error: 'Could not select that mailbox provider. Connect it first.', code: 'primary_provider_failed' }, { status: 409 });
  }
}
