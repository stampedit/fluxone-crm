import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { prepareDueFollowUps } from '@/lib/server/followUps';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  try {
    const body = await request.json().catch(() => ({}));
    const result = await prepareDueFollowUps({
      accountId: auth.membership.account_id,
      userId: auth.user.id,
      limit: body?.limit,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Follow-ups could not be prepared.', code: 'follow_up_prepare_failed' }, { status: 502 });
  }
}
