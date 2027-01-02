import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { syncGmailReplies } from '@/lib/server/replySync';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const result = await syncGmailReplies({ accountId: auth.membership.account_id, limit: body?.limit });
    return NextResponse.json({ success: true, provider: 'gmail', ...result });
  } catch (error) {
    const status = ['mail_read_not_enabled', 'mailbox_disconnected', 'token_refresh_failed'].includes(error.code) ? 503 : 502;
    return NextResponse.json({ error: error.message || 'Gmail reply synchronization failed.', code: error.code || 'reply_sync_failed' }, { status });
  }
}
