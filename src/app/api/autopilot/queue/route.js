import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { assignLeadsToAutopilot } from '@/lib/server/autopilot';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  const leadIds = [...new Set((Array.isArray(body.leadIds) ? body.leadIds : []).filter((id) => UUID_RE.test(String(id))))];
  if (!leadIds.length || leadIds.length > 100) {
    return NextResponse.json({ error: 'Select between 1 and 100 leads.' }, { status: 400 });
  }
  const dailySendLimit = Math.min(Math.max(Number(body.campaign?.dailySendLimit) || 10, 1), 100);
  try {
    const result = await assignLeadsToAutopilot({
      client: auth.supabase,
      accountId: auth.membership.account_id,
      leadIds,
      config: {
        serviceArea: String(body.campaign?.serviceArea || 'Sioux Falls, SD').slice(0, 120),
        targetIndustries: Array.isArray(body.campaign?.targetIndustries) ? body.campaign.targetIndustries.map(String) : undefined,
        dailySendLimit,
        followUpIntervals: body.campaign?.followUpIntervals,
        initialMessageType: body.campaign?.initialMessageType,
      },
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not assign leads to Autopilot.' }, { status: 500 });
  }
}
