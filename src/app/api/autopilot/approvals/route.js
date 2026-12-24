import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { reviewAutopilotDraft } from '@/lib/server/autopilot';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  if (!UUID_RE.test(String(body.queueItemId || '')) || !['approve', 'request_revision'].includes(body.action)) {
    return NextResponse.json({ error: 'A valid queue item and review action are required.' }, { status: 400 });
  }
  try {
    await reviewAutopilotDraft({
      client: auth.supabase,
      accountId: auth.membership.account_id,
      queueItemId: body.queueItemId,
      action: body.action,
      userId: auth.user.id,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not review the draft.' }, { status: 500 });
  }
}
