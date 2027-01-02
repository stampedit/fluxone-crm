import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { prepareControlledTestMessage } from '@/lib/server/controlledTestMessage';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;
  try {
    const body = await request.json().catch(() => ({}));
    const result = await prepareControlledTestMessage({
      accountId: auth.membership.account_id,
      userId: auth.user.id,
      recipientEmail: body?.recipientEmail,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json({
      error: error.message || 'The controlled test message could not be prepared.',
      code: error.code || 'controlled_test_prepare_failed',
    }, { status: error.status || 502 });
  }
}
