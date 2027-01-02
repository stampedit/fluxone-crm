import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { processApprovedMessages } from '@/lib/server/outreachSend';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    if (body?.messageId && !UUID_RE.test(String(body.messageId))) {
      return NextResponse.json({ error: 'The selected durable message record is invalid.', code: 'invalid_message_record' }, { status: 400 });
    }
    const result = await processApprovedMessages({
      accountId: auth.membership.account_id,
      userId: auth.user.id,
      limit: body?.limit || 1,
      messageId: body?.messageId || null,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Approved outreach could not be processed.', code: error.code || 'send_queue_failed' }, { status: 502 });
  }
}
