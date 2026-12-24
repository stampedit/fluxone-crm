import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { setCampaignPaused } from '@/lib/server/autopilot';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  if (!['pause', 'resume'].includes(body.action)) {
    return NextResponse.json({ error: 'Supported actions are pause and resume.' }, { status: 400 });
  }
  try {
    const campaign = await setCampaignPaused({
      client: auth.supabase,
      accountId: auth.membership.account_id,
      paused: body.action === 'pause',
    });
    return NextResponse.json({ campaign });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not update Autopilot.' }, { status: 500 });
  }
}
