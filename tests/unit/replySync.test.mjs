import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getServiceSupabase: vi.fn(),
  getValidMicrosoftConnection: vi.fn(),
  graphFetch: vi.fn(),
}));

vi.mock('@/lib/server/microsoftGraph', () => ({
  getServiceSupabase: mocks.getServiceSupabase,
  getValidMicrosoftConnection: mocks.getValidMicrosoftConnection,
  graphFetch: mocks.graphFetch,
}));

import { syncMicrosoftReplies, updateReplyDisposition } from '@/lib/server/replySync';

const original = {
  id: 'original-1',
  account_id: 'account-1',
  lead_id: 'lead-1',
  campaign_id: 'campaign-1',
  conversation_id: 'conversation-1',
  recipient_email: 'prospect@example.com',
  subject: 'Cleaning services',
  status: 'provider_accepted',
};

const graphMessage = {
  id: 'inbox-1',
  conversationId: 'conversation-1',
  internetMessageId: '<internet-1>',
  subject: 'Re: Cleaning services',
  bodyPreview: 'Please unsubscribe me and stop emailing.',
  body: { contentType: 'html', content: '<p>Please unsubscribe me.</p><p>Full HTML reply body</p>' },
  from: { emailAddress: { address: 'prospect@example.com', name: 'Prospect' } },
  toRecipients: [{ emailAddress: { address: 'mailbox@mcs.test' } }],
  receivedDateTime: '2026-01-10T10:00:00.000Z',
  isDraft: false,
};

const fakeSupabase = () => {
  const writes = [];
  const reply = {
    id: 'reply-row-1',
    account_id: 'account-1',
    lead_id: 'lead-1',
    sender_email: 'prospect@example.com',
    classification: 'opt_out',
    requires_attention: true,
    received_at: graphMessage.receivedDateTime,
  };
  const chainFor = (table) => {
    const filters = [];
    const chain = {
      table,
      select: vi.fn(() => chain),
      update: vi.fn((value) => { writes.push({ table, operation: 'update', value }); return chain; }),
      insert: vi.fn((value) => { writes.push({ table, operation: 'insert', value }); return chain; }),
      upsert: vi.fn((value) => { writes.push({ table, operation: 'upsert', value }); return chain; }),
      eq: vi.fn((_column, value) => { filters.push(value); return chain; }),
      ilike: vi.fn(() => chain),
      in: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      single: vi.fn(async () => ({ data: table === 'outreach_replies' ? reply : original, error: null })),
      maybeSingle: vi.fn(async () => ({
        data: table === 'lead_messages' && filters.includes('conversation-1')
          ? original
          : table === 'leads'
            ? { id: 'lead-1', status: 'responded' }
            : null,
        error: null,
      })),
      then: (resolve) => resolve({ data: [], error: null }),
    };
    return chain;
  };
  const service = { from: vi.fn((table) => chainFor(table)) };
  mocks.getServiceSupabase.mockReturnValue(service);
  return { service, writes };
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getValidMicrosoftConnection.mockResolvedValue({
    accessToken: 'access-token',
    connection: { id: 'mailbox-1', email: 'mailbox@mcs.test', scopes: ['Mail.Read'] },
  });
  mocks.graphFetch.mockResolvedValue({ value: [graphMessage, { ...graphMessage, id: 'unrelated', conversationId: 'other' }] });
});

describe('Microsoft reply synchronization', () => {
  it('stores only correlated replies, suppresses opt-outs, and cancels pending follow-ups', async () => {
    const { writes } = fakeSupabase();
    const result = await syncMicrosoftReplies({ accountId: 'account-1', limit: 10 });
    expect(result.synced).toBe(1);
    expect(result.results[0].classification).toBe('opt_out');
    expect(writes.some((write) => write.table === 'outreach_replies' && write.operation === 'insert' && write.value.provider_message_id === 'inbox-1')).toBe(true);
    expect(writes.some((write) => write.table === 'outreach_replies' && write.operation === 'insert' && write.value.body_text.includes('Full HTML reply body'))).toBe(true);
    expect(writes.some((write) => write.table === 'lead_messages' && write.operation === 'update' && write.value.status === 'cancelled')).toBe(true);
    expect(writes.some((write) => write.table === 'contact_suppressions' && write.operation === 'upsert' && write.value.reason === 'opt_out')).toBe(true);
    expect(writes.some((write) => write.table === 'lead_activities' && write.operation === 'insert' && write.value.activity_type === 'reply_received')).toBe(true);
  });


  it('applies owner-confirmed classifications to the sales pipeline', async () => {
    const { writes } = fakeSupabase();
    const reply = await updateReplyDisposition({
      accountId: 'account-1',
      userId: 'user-1',
      replyId: 'reply-row-1',
      disposition: 'resolved',
      classification: 'requested_walkthrough',
    });
    expect(reply.id).toBe('reply-row-1');
    expect(writes.some((write) => write.table === 'outreach_replies' && write.operation === 'update' && write.value.classification === 'requested_walkthrough')).toBe(true);
    expect(writes.some((write) => write.table === 'leads' && write.operation === 'update' && write.value.status === 'interested')).toBe(true);
  });

  it('fails closed when Mail.Read is not granted', async () => {
    fakeSupabase();
    mocks.getValidMicrosoftConnection.mockResolvedValue({
      accessToken: 'access-token',
      connection: { id: 'mailbox-1', email: 'mailbox@mcs.test', scopes: ['Mail.Send'] },
    });
    await expect(syncMicrosoftReplies({ accountId: 'account-1' })).rejects.toMatchObject({ code: 'mail_read_not_enabled' });
    expect(mocks.graphFetch).not.toHaveBeenCalled();
  });
});
