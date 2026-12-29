import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { processAutopilotQueue } from '@/lib/server/autopilot';
import { prepareDueFollowUps } from '@/lib/server/followUps';
import { processApprovedMessages } from '@/lib/server/outreachSend';
import { syncMicrosoftReplies } from '@/lib/server/replySync';
import { getServiceSupabase } from '@/lib/server/microsoftGraph';

const secretsMatch = (actual, expected) => {
  const actualBuffer = Buffer.from(String(actual || ''));
  const expectedBuffer = Buffer.from(String(expected || ''));
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
};

const workerConfig = () => ({
  secret: process.env.OUTREACH_WORKER_SECRET || process.env.CRON_SECRET || '',
  accountId: process.env.OUTREACH_WORKER_ACCOUNT_ID || '',
  userId: process.env.OUTREACH_WORKER_USER_ID || '',
});

async function authorizeWorker(request) {
  const config = workerConfig();
  if (!config.secret || !config.accountId || !config.userId) {
    return { error: NextResponse.json({ error: 'The controlled outreach worker is not configured.', code: 'worker_not_configured' }, { status: 503 }) };
  }
  const authorization = request.headers.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!secretsMatch(token, config.secret)) {
    return { error: NextResponse.json({ error: 'Unauthorized worker request.', code: 'worker_unauthorized' }, { status: 401 }) };
  }
  const { data: membership, error } = await getServiceSupabase()
    .from('account_members')
    .select('account_id,user_id,role,status')
    .eq('account_id', config.accountId)
    .eq('user_id', config.userId)
    .eq('status', 'active')
    .in('role', ['admin', 'operator'])
    .maybeSingle();
  if (error || !membership) {
    return { error: NextResponse.json({ error: 'The configured worker user is not an active workspace operator.', code: 'worker_membership_invalid' }, { status: 503 }) };
  }
  return config;
}

async function runWorker(request) {
  const config = await authorizeWorker(request);
  if (config.error) return config.error;

  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
  const query = new URL(request.url).searchParams;
  const flag = (name) => body[name] !== false && query.get(name) !== 'false';
  const includeAutopilot = flag('includeAutopilot');
  const includeReplies = flag('includeReplies');
  const includeFollowUps = flag('includeFollowUps');
  const includeSending = flag('includeSending');
  const result = { success: true, autopilot: null, replies: null, followUps: null, sending: null, errors: [] };

  if (includeAutopilot) {
    try {
      result.autopilot = await processAutopilotQueue({ accountId: config.accountId, userId: config.userId, limit: 1 });
    } catch (error) {
      result.errors.push({ step: 'autopilot', error: error.message });
    }
  }
  if (includeReplies) {
    try {
      result.replies = await syncMicrosoftReplies({ accountId: config.accountId, limit: 25 });
    } catch (error) {
      result.errors.push({ step: 'replies', error: error.message, code: error.code || null });
    }
  }
  if (includeFollowUps) {
    try {
      result.followUps = await prepareDueFollowUps({ accountId: config.accountId, userId: config.userId, limit: 10 });
    } catch (error) {
      result.errors.push({ step: 'followUps', error: error.message });
    }
  }
  if (includeSending) {
    try {
      result.sending = await processApprovedMessages({ accountId: config.accountId, userId: config.userId, limit: 1 });
    } catch (error) {
      result.errors.push({ step: 'sending', error: error.message });
    }
  }
  return NextResponse.json(result, { status: result.errors.length ? 207 : 200 });
}

export async function GET(request) {
  return runWorker(request);
}

export async function POST(request) {
  return runWorker(request);
}
