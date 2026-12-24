import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { processAutopilotQueue } from '@/lib/server/autopilot';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  try {
    const result = await processAutopilotQueue({
      accountId: auth.membership.account_id,
      userId: auth.user.id,
      limit: Math.min(Math.max(Number(body.limit) || 1, 1), 10),
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not process the Autopilot queue.' }, { status: 500 });
  }
}
