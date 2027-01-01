import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { updateReplyDisposition } from '@/lib/server/replySync';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const asIdList = (value) => [...new Set((Array.isArray(value) ? value : value ? [value] : [])
  .map((item) => String(item || ''))
  .filter((item) => UUID_RE.test(item)))];

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  try {
    const body = await request.json();
    const replyIds = asIdList(body.replyIds || body.replyId);
    if (!replyIds.length || replyIds.length > 100 || !body?.disposition) {
      return NextResponse.json({ error: 'Between 1 and 100 valid replies and a disposition are required.', code: 'missing_fields' }, { status: 400 });
    }
    const results = [];
    for (const replyId of replyIds) {
      try {
        const reply = await updateReplyDisposition({
          accountId: auth.membership.account_id,
          userId: auth.user.id,
          replyId,
          disposition: body.disposition,
          classification: body.classification,
        });
        results.push({ replyId, ok: true, reply });
      } catch (error) {
        results.push({ replyId, ok: false, error: error.message || 'Reply update failed.' });
      }
    }
    const failed = results.filter((result) => !result.ok);
    if (replyIds.length === 1 && failed.length) {
      return NextResponse.json({ error: failed[0].error, code: 'reply_disposition_failed' }, { status: 502 });
    }
    return NextResponse.json({ success: failed.length === 0, updated: results.length - failed.length, failed: failed.length, results }, { status: failed.length ? 207 : 200 });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Reply disposition could not be updated.', code: 'reply_disposition_failed' }, { status: 502 });
  }
}
