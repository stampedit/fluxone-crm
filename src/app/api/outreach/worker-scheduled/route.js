import { NextResponse } from 'next/server';
import { executeControlledWorker, getWorkerConfig, workerMembershipIsValid } from '@/lib/server/outreachWorker';

const SCHEDULE_NAME = 'fluxone-controlled-outreach-worker';
const SCHEDULE_EVENT_TYPE = 'com.vercel.schedule.v1beta';

const requiredHeaders = [
  'ce-id',
  'ce-source',
  'ce-vssscheduleid',
  'ce-vssschedulename',
  'ce-vssnamespace',
  'ce-vssscheduledat',
  'ce-vssschedulesource',
  'ce-vssexpression',
];

function scheduleDispatchError(request) {
  if (request.headers.get('ce-specversion') !== '1.0') return 'Unrecognized schedule CloudEvent spec version.';
  if (request.headers.get('ce-type') !== SCHEDULE_EVENT_TYPE) return 'Unrecognized schedule CloudEvent type.';
  for (const header of requiredHeaders) {
    if (!request.headers.get(header)) return `Missing schedule header ${header}.`;
  }
  if (request.headers.get('ce-vssschedulename') !== SCHEDULE_NAME) return 'Unexpected schedule name.';
  if (Number.isNaN(Date.parse(request.headers.get('ce-vssscheduledat')))) return 'Invalid scheduled-at timestamp.';
  return null;
}

export async function POST(request) {
  const dispatchError = scheduleDispatchError(request);
  if (dispatchError) {
    return NextResponse.json({ error: dispatchError, code: 'invalid_schedule_dispatch' }, { status: 400 });
  }

  const config = getWorkerConfig();
  if (!config.accountId || !config.userId) {
    return NextResponse.json({ error: 'The controlled outreach worker is not configured.', code: 'worker_not_configured' }, { status: 503 });
  }
  if (!(await workerMembershipIsValid(config))) {
    return NextResponse.json({ error: 'The configured worker user is not an active workspace operator.', code: 'worker_membership_invalid' }, { status: 503 });
  }

  const result = await executeControlledWorker({ accountId: config.accountId, userId: config.userId });
  return NextResponse.json(result, { status: result.errors.length ? 207 : 200 });
}
