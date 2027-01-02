import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getServiceSupabase: vi.fn(),
  getValidMicrosoftConnection: vi.fn(),
  graphFetch: vi.fn(),
  getValidGmailConnection: vi.fn(),
  gmailFetch: vi.fn(),
  getSelectedMailboxConnection: vi.fn(),
}));

vi.mock('@/lib/server/microsoftGraph', () => ({
  getServiceSupabase: mocks.getServiceSupabase,
  getValidMicrosoftConnection: mocks.getValidMicrosoftConnection,
  graphFetch: mocks.graphFetch,
}));

vi.mock('@/lib/server/gmail', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getValidGmailConnection: mocks.getValidGmailConnection,
    gmailFetch: mocks.gmailFetch,
  };
});

vi.mock('@/lib/server/mailboxProviders', () => ({
  getSelectedMailboxConnection: mocks.getSelectedMailboxConnection,
}));

import { GMAIL_READONLY_SCOPE } from '@/lib/server/gmail';
import { syncGmailReplies, syncSelectedMailboxReplies } from '@/lib/server/replySync';

const original = {
  id: 'original-1',
  account_id: 'account-1',
  lead_id: 'lead-1',
  campaign_id: 'campaign-1',
  conversation_id: 'thread-1',
  recipient_email: 'prospect@example.com',
  subject: 'Cleaning services',
  status: 'provider_accepted',
};
const gmailMessage = {
  id: 'gmail-reply-1',
  threadId: 'thread-1',
  internalDate: '1768000000000',
  snippet: 'Please unsubscribe me and stop emailing.',
  labelIds: ['INBOX'],
  payload: {
    mimeType: 'text/plain',
    body: { data: Buffer.from('Please unsubscribe me and stop emailing.\n\nFull reply body').toString('base64url') },
    headers: [
      { name: 'Subject', value: 'Re: Cleaning services' },
      { name: 'From', value: 'Prospect <prospect@example.com>' },
      { name: 'To', value: 'owner@gmail.com' },
      { name: 'Message-ID', value: '<reply@example.com>' },
    ],
  },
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
    received_at: new Date(Number(gmailMessage.internalDate)).toISOString(),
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
        data: table === 'lead_messages' && filters.includes('thread-1') ? original : null,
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
  mocks.getValidGmailConnection.mockResolvedValue({
    accessToken: 'google-access-token',
    connection: { id: 'mailbox-1', email: 'owner@gmail.com', scopes: [GMAIL_READONLY_SCOPE] },
  });
  mocks.gmailFetch.mockImplementation(async (path) => {
    if (path.startsWith('/messages?')) return { messages: [{ id: 'gmail-reply-1' }, { id: 'outgoing-1' }] };
    if (path.startsWith('/messages/gmail-reply-1')) return gmailMessage;
    if (path.startsWith('/messages/outgoing-1')) return { ...gmailMessage, id: 'outgoing-1', labelIds: ['SENT'] };
    throw new Error(`Unexpected Gmail path ${path}`);
  });
});

describe('Gmail reply synchronization', () => {
  it('stores correlated Gmail replies, ignores outgoing messages and cancels follow-ups', async () => {
    const { writes } = fakeSupabase();
    const result = await syncGmailReplies({ accountId: 'account-1', limit: 10 });
    expect(result.scanned).toBe(1);
    expect(result.synced).toBe(1);
    expect(result.results[0].classification).toBe('opt_out');
    expect(writes.some((write) => write.table === 'outreach_replies' && write.operation === 'insert' && write.value.provider === 'gmail')).toBe(true);
    expect(writes.some((write) => write.table === 'outreach_replies' && write.operation === 'insert' && write.value.conversation_id === 'thread-1')).toBe(true);
    expect(writes.some((write) => write.table === 'outreach_replies' && write.operation === 'insert' && write.value.body_text.includes('Full reply body'))).toBe(true);
    expect(writes.some((write) => write.table === 'lead_messages' && write.operation === 'update' && write.value.status === 'cancelled')).toBe(true);
    expect(writes.some((write) => write.table === 'contact_suppressions' && write.operation === 'upsert' && write.value.reason === 'opt_out')).toBe(true);
  });

  it('fails closed when Gmail readonly is not granted', async () => {
    fakeSupabase();
    mocks.getValidGmailConnection.mockResolvedValue({
      accessToken: 'google-access-token',
      connection: { id: 'mailbox-1', email: 'owner@gmail.com', scopes: ['openid', 'email'] },
    });
    await expect(syncGmailReplies({ accountId: 'account-1' })).rejects.toMatchObject({ code: 'mail_read_not_enabled' });
    expect(mocks.gmailFetch).not.toHaveBeenCalled();
  });

  it('uses the explicitly selected Gmail provider for generic reply synchronization', async () => {
    fakeSupabase();
    mocks.getSelectedMailboxConnection.mockResolvedValue({ provider: 'gmail', email: 'owner@gmail.com', status: 'connected', is_primary: true });
    const result = await syncSelectedMailboxReplies({ accountId: 'account-1', limit: 5 });
    expect(result.provider).toBe('gmail');
    expect(result.synced).toBe(1);
  });
});
