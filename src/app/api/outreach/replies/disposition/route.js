import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { updateReplyDisposition } from '@/lib/server/replySync';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  try {
    const body = await request.json();
    if (!body?.replyId || !body?.disposition) return NextResponse.json({ error: 'replyId and disposition are required.', code: 'missing_fields' }, { status: 400 });
    const reply = await updateReplyDisposition({
      accountId: auth.membership.account_id,
      userId: auth.user.id,
      replyId: body.replyId,
      disposition: body.disposition,
      classification: body.classification,
    });
    return NextResponse.json({ success: true, reply });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Reply disposition could not be updated.', code: 'reply_disposition_failed' }, { status: 502 });
  }
}
