import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { getWorkspaceSenderIdentity, validateSenderIdentityPatch } from '@/lib/server/senderIdentity';

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ settings: await getWorkspaceSenderIdentity(auth.membership.account_id) });
  } catch {
    return NextResponse.json({ error: 'Could not load workspace sender settings.', code: 'settings_unavailable' }, { status: 503 });
  }
}

export async function PUT(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;
  const body = await request.json().catch(() => ({}));
  let patch;
  try {
    patch = validateSenderIdentityPatch(body);
  } catch (error) {
    return NextResponse.json({ error: error.message, code: 'invalid_settings' }, { status: 400 });
  }
  if (!Object.keys(patch).length) return NextResponse.json({ error: 'No supported settings were provided.', code: 'empty_settings' }, { status: 400 });

  const { data, error } = await auth.supabase
    .from('workspace_settings')
    .upsert({ account_id: auth.membership.account_id, ...patch }, { onConflict: 'account_id' })
    .select()
    .single();
  if (error) return NextResponse.json({ error: 'Could not save workspace sender settings.', code: 'settings_save_failed' }, { status: 503 });
  return NextResponse.json({ success: true, settings: data });
}
