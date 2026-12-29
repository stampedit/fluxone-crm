import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { processApprovedMessages } from '@/lib/server/outreachSend';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const result = await processApprovedMessages({
      accountId: auth.membership.account_id,
      userId: auth.user.id,
      limit: body?.limit || 1,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Approved outreach could not be processed.', code: error.code || 'send_queue_failed' }, { status: 502 });
  }
}
