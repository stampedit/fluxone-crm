import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { reviewAutopilotDraft, reviewStandaloneMessage } from '@/lib/server/autopilot';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  const queueItemId = String(body.queueItemId || '');
  const messageId = String(body.messageId || '');
  const hasExactlyOneTarget = Boolean(queueItemId) !== Boolean(messageId);
  const targetIsValid = queueItemId ? UUID_RE.test(queueItemId) : UUID_RE.test(messageId);
  if (!hasExactlyOneTarget || !targetIsValid || !['approve', 'request_revision'].includes(body.action)) {
    return NextResponse.json({ error: 'Exactly one valid queue item or message and a valid review action are required.' }, { status: 400 });
  }
  try {
    if (queueItemId) {
      await reviewAutopilotDraft({
        client: auth.supabase,
        accountId: auth.membership.account_id,
        queueItemId,
        action: body.action,
        userId: auth.user.id,
      });
    } else {
      await reviewStandaloneMessage({
        client: auth.supabase,
        accountId: auth.membership.account_id,
        messageId,
        action: body.action,
        userId: auth.user.id,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not review the draft.' }, { status: 500 });
  }
}
