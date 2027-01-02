import { processAutopilotQueue } from '@/lib/server/autopilot';
import { prepareDueFollowUps } from '@/lib/server/followUps';
import { getServiceSupabase } from '@/lib/server/microsoftGraph';
import { processApprovedMessages } from '@/lib/server/outreachSend';
import { syncSelectedMailboxReplies } from '@/lib/server/replySync';

export const getWorkerConfig = () => ({
  secret: process.env.OUTREACH_WORKER_SECRET || process.env.CRON_SECRET || '',
  accountId: process.env.OUTREACH_WORKER_ACCOUNT_ID || '',
  userId: process.env.OUTREACH_WORKER_USER_ID || '',
});

export async function workerMembershipIsValid(config) {
  const { data: membership, error } = await getServiceSupabase()
    .from('account_members')
    .select('account_id,user_id,role,status')
    .eq('account_id', config.accountId)
    .eq('user_id', config.userId)
    .eq('status', 'active')
    .in('role', ['admin', 'operator'])
    .maybeSingle();
  return !error && Boolean(membership);
}

export async function executeControlledWorker({ accountId, userId, includeAutopilot = true, includeReplies = true, includeFollowUps = true, includeSending = true }) {
  const result = { success: true, autopilot: null, replies: null, followUps: null, sending: null, errors: [] };

  if (includeAutopilot) {
    try {
      result.autopilot = await processAutopilotQueue({ accountId, userId, limit: 1 });
    } catch (error) {
      result.errors.push({ step: 'autopilot', error: error.message });
    }
  }
  if (includeReplies) {
    try {
      result.replies = await syncSelectedMailboxReplies({ accountId, limit: 25 });
    } catch (error) {
      result.errors.push({ step: 'replies', error: error.message, code: error.code || null });
    }
  }
  if (includeFollowUps) {
    try {
      result.followUps = await prepareDueFollowUps({ accountId, userId, limit: 10 });
    } catch (error) {
      result.errors.push({ step: 'followUps', error: error.message });
    }
  }
  if (includeSending) {
    try {
      result.sending = await processApprovedMessages({ accountId, userId, limit: 1 });
    } catch (error) {
      result.errors.push({ step: 'sending', error: error.message });
    }
  }
  return result;
}
