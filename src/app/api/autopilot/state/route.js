import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { getAutopilotState } from '@/lib/server/autopilot';

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  try {
    return NextResponse.json(await getAutopilotState({ client: auth.supabase, accountId: auth.membership.account_id }));
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not load Autopilot state.' }, { status: 500 });
  }
}
