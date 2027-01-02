import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { cancelAutopilotCampaign, saveAutopilotCampaignSettings, setCampaignPaused } from '@/lib/server/autopilot';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  if (!['pause', 'resume', 'cancel', 'update_settings'].includes(body.action)) {
    return NextResponse.json({ error: 'Supported actions are pause, resume, cancel, and update_settings.' }, { status: 400 });
  }
  try {
    let campaign;
    if (body.action === 'cancel') {
      campaign = await cancelAutopilotCampaign({
        client: auth.supabase,
        accountId: auth.membership.account_id,
      });
    } else if (body.action === 'update_settings') {
      campaign = await saveAutopilotCampaignSettings({
        client: auth.supabase,
        accountId: auth.membership.account_id,
        config: {
          serviceArea: body.settings?.serviceArea,
          targetIndustries: body.settings?.targetIndustries,
          dailySendLimit: body.settings?.dailySendLimit,
          followUpIntervals: body.settings?.followUpIntervals,
          initialMessageType: body.settings?.initialMessageType,
        },
      });
    } else {
      campaign = await setCampaignPaused({
        client: auth.supabase,
        accountId: auth.membership.account_id,
        paused: body.action === 'pause',
      });
    }
    return NextResponse.json({ campaign });
  } catch (error) {
    return NextResponse.json({ error: error.message || 'Could not update Autopilot.' }, { status: 500 });
  }
}
