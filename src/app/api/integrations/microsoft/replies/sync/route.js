import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { syncMicrosoftReplies } from '@/lib/server/replySync';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const result = await syncMicrosoftReplies({
      accountId: auth.membership.account_id,
      limit: body?.limit,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const status = error.code === 'mail_read_not_enabled' ? 503 : 502;
    return NextResponse.json({ error: error.message || 'Reply synchronization failed.', code: error.code || 'reply_sync_failed' }, { status });
  }
}
