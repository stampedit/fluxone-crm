import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { executeControlledWorker, getWorkerConfig, workerMembershipIsValid } from '@/lib/server/outreachWorker';

const secretsMatch = (actual, expected) => {
  const actualBuffer = Buffer.from(String(actual || ''));
  const expectedBuffer = Buffer.from(String(expected || ''));
  return actualBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
};

async function authorizeWorker(request) {
  const config = getWorkerConfig();
  if (!config.secret || !config.accountId || !config.userId) {
    return { error: NextResponse.json({ error: 'The controlled outreach worker is not configured.', code: 'worker_not_configured' }, { status: 503 }) };
  }
  const authorization = request.headers.get('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!secretsMatch(token, config.secret)) {
    return { error: NextResponse.json({ error: 'Unauthorized worker request.', code: 'worker_unauthorized' }, { status: 401 }) };
  }
  if (!(await workerMembershipIsValid(config))) {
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
  const result = await executeControlledWorker({
    accountId: config.accountId,
    userId: config.userId,
    includeAutopilot: flag('includeAutopilot'),
    includeReplies: flag('includeReplies'),
    includeFollowUps: flag('includeFollowUps'),
    includeSending: flag('includeSending'),
  });
  return NextResponse.json(result, { status: result.errors.length ? 207 : 200 });
}

export async function GET(request) {
  return runWorker(request);
}

export async function POST(request) {
  return runWorker(request);
}
