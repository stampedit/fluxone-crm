import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { AGENT_ACTIONS, AgentActionError, executeAgentAction } from '@/lib/server/agentActions';

const MAX_BODY_BYTES = 64 * 1024;

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  return NextResponse.json({
    actions: AGENT_ACTIONS,
    notes: [
      'Workspace isolation is enforced through the authenticated membership.',
      'send_message additionally requires the workspace admin role and confirmExternalCommunication=true.',
      'Actions are audited without storing secrets, tokens or full message bodies.',
    ],
  });
}

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  try {
    if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Request body is too large', code: 'body_too_large' }, { status: 413 });
    }
    const body = await request.json();
    const action = body.action;
    const input = body.input && typeof body.input === 'object' && !Array.isArray(body.input) ? body.input : {};
    if (typeof action !== 'string' || !action.trim()) {
      return NextResponse.json({ error: 'action is required', code: 'missing_action' }, { status: 400 });
    }
    const output = await executeAgentAction({ auth, action, input });
    return NextResponse.json({ ok: true, action, output });
  } catch (error) {
    if (error instanceof AgentActionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error('Agent action failed:', error);
    return NextResponse.json({ error: 'Agent action failed', code: 'agent_action_failed' }, { status: 500 });
  }
}
