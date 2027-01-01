import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { reviewAutopilotDraft, reviewStandaloneMessage } from '@/lib/server/autopilot';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const asIdList = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : [])
  .map((item) => String(item || ''))
  .filter((item) => UUID_RE.test(item)))];

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  const queueItemIds = asIdList(body.queueItemIds || body.queueItemId);
  const messageIds = asIdList(body.messageIds || body.messageId);
  const total = queueItemIds.length + messageIds.length;
  if (!total || total > 100 || !['approve', 'request_revision', 'cancel'].includes(body.action)) {
    return NextResponse.json({ error: 'Provide between 1 and 100 valid queue items or messages and a valid review action.' }, { status: 400 });
  }

  const results = [];
  const review = async (kind, id) => {
    try {
      if (kind === 'queue') {
        await reviewAutopilotDraft({
          client: auth.supabase,
          accountId: auth.membership.account_id,
          queueItemId: id,
          action: body.action,
          userId: auth.user.id,
        });
      } else {
        await reviewStandaloneMessage({
          client: auth.supabase,
          accountId: auth.membership.account_id,
          messageId: id,
          action: body.action,
          userId: auth.user.id,
        });
      }
      results.push({ kind, id, ok: true });
    } catch (error) {
      results.push({ kind, id, ok: false, error: error.message || 'Review failed.' });
    }
  };

  for (const id of queueItemIds) await review('queue', id);
  for (const id of messageIds) await review('message', id);

  const failed = results.filter((result) => !result.ok);
  if (total === 1 && failed.length) {
    return NextResponse.json({ error: failed[0].error }, { status: 500 });
  }
  return NextResponse.json({ ok: failed.length === 0, reviewed: results.length - failed.length, failed: failed.length, results }, { status: failed.length ? 207 : 200 });
}
