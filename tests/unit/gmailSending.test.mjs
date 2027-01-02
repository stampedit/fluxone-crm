import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chooseSendingProvider: vi.fn(),
  getServiceSupabase: vi.fn(),
  getValidGmailConnection: vi.fn(),
  gmailFetch: vi.fn(),
  markGmailConnectionRevoked: vi.fn(),
}));

vi.mock('@/lib/server/mailboxProviders', () => ({
  chooseSendingProvider: mocks.chooseSendingProvider,
}));

vi.mock('@/lib/server/microsoftGraph', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getServiceSupabase: mocks.getServiceSupabase,
  };
});

vi.mock('@/lib/server/gmail', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getValidGmailConnection: mocks.getValidGmailConnection,
    gmailFetch: mocks.gmailFetch,
    markGmailConnectionRevoked: mocks.markGmailConnectionRevoked,
  };
});

import { buildGmailMimeMessage, GmailError } from '@/lib/server/gmail';
import { sendApprovedMessage } from '@/lib/server/outreachSend';

const messageRecordId = '123e4567-e89b-42d3-a456-426614174000';
const pdfContent = Buffer.from('%PDF-1.4 gmail test').toString('base64');
const pdfAttachment = {
  filename: 'controlled.pdf',
  contentType: 'application/pdf',
  content: pdfContent,
  size: Buffer.from(pdfContent, 'base64').length,
};
const baseRecord = {
  id: messageRecordId,
  account_id: 'account-1',
  lead_id: 'lead-1',
  recipient_email: 'owner-controlled@example.com',
  sender_email: 'owner@gmail.com',
  subject: 'Controlled Gmail verification',
  body: 'Controlled body',
  html_body: '<p>Controlled HTML</p>',
  status: 'approved',
  approved_at: new Date().toISOString(),
  approved_by: 'user-1',
  approval_fingerprint: 'fingerprint',
  direction: 'outbound',
  provider_attempted_at: null,
  sent_at: null,
};

const fakeService = ({ record = baseRecord, attachments = [pdfAttachment], rpcData = null, leadStatus = 'qualified' } = {}) => {
  const updates = [];
  const service = {
    rpc: vi.fn(async () => ({ data: rpcData || record, error: null })),
    from: vi.fn((table) => {
      let operation = null;
      const chain = {
        table,
        select: vi.fn(() => chain),
        insert: vi.fn(() => chain),
        update: vi.fn((value) => { operation = 'update'; updates.push({ table, value }); return chain; }),
        eq: vi.fn(() => chain),
        in: vi.fn(() => chain),
        order: vi.fn(async () => ({ data: table === 'message_attachments' ? attachments.map((attachment) => ({
          filename: attachment.filename,
          content_type: attachment.contentType,
          size_bytes: attachment.size,
          content_base64: attachment.content,
        })) : [], error: null })),
        maybeSingle: vi.fn(async () => {
          if (operation === 'update') return { data: { ...record, ...updates[updates.length - 1].value }, error: null };
          return { data: table === 'lead_messages' ? record : table === 'leads' ? { id: record.lead_id, status: leadStatus } : null, error: null };
        }),
      };
      return chain;
    }),
  };
  mocks.getServiceSupabase.mockReturnValue(service);
  return { service, updates };
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.OUTREACH_APPROVED_TEST_RECIPIENTS = 'owner-controlled@example.com';
  delete process.env.OUTREACH_LIVE_SENDING_ENABLED;
  mocks.chooseSendingProvider.mockResolvedValue({
    provider: 'gmail',
    connection: { provider: 'gmail', email: 'owner@gmail.com', status: 'connected', is_primary: true },
  });
  mocks.getValidGmailConnection.mockResolvedValue({
    accessToken: 'google-access-token',
    connection: { id: 'mailbox-1', email: 'owner@gmail.com' },
  });
  mocks.gmailFetch.mockImplementation(async (path) => {
    if (path === '/messages/send') return { id: 'gmail-message-1', threadId: 'gmail-thread-1' };
    if (path.startsWith('/messages/gmail-message-1')) return {
      id: 'gmail-message-1',
      threadId: 'gmail-thread-1',
      payload: { headers: [{ name: 'Message-ID', value: '<sent-message@example.com>' }] },
    };
    throw new Error(`Unexpected Gmail path ${path}`);
  });
});

describe('Gmail durable sending lifecycle', () => {
  it('sends approved text, HTML and PDF content through the mocked Gmail provider', async () => {
    fakeService();
    const result = await sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId });
    expect(result.success).toBe(true);
    expect(result.provider).toBe('gmail');
    expect(result.messageId).toBe('gmail-message-1');
    expect(result.conversationId).toBe('gmail-thread-1');
    expect(result.internetMessageId).toBe('<sent-message@example.com>');
    expect(mocks.gmailFetch).toHaveBeenCalledWith('/messages/send', expect.objectContaining({ method: 'POST', accessToken: 'google-access-token' }));
    const raw = mocks.gmailFetch.mock.calls[0][1].body.raw;
    const mime = Buffer.from(raw, 'base64url').toString('utf8');
    expect(mime).toContain('From: owner@gmail.com');
    expect(mime).toContain('To: owner-controlled@example.com');
    expect(mime).toContain('Subject: Controlled Gmail verification');
    expect(mime).toContain('Content-Type: application/pdf; name="controlled.pdf"');
    expect(mime).toContain(Buffer.from(pdfContent, 'base64').toString('base64'));
  });

  it('advances the lead to contacted after provider acceptance', async () => {
    const { updates } = fakeService();
    await sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId });
    expect(updates.some((write) => write.table === 'leads' && write.value.status === 'contacted')).toBe(true);
  });


  it('does not regress a won or lost lead after a send is accepted', async () => {
    const { updates } = fakeService({ leadStatus: 'won' });
    await sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId });
    expect(updates.some((write) => write.table === 'leads')).toBe(false);
  });

  it('blocks approved future follow-ups until their scheduled time', async () => {
    fakeService({ record: { ...baseRecord, scheduled_for: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() } });
    await expect(sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId }))
      .rejects.toMatchObject({ code: 'message_not_due' });
    expect(mocks.gmailFetch).not.toHaveBeenCalled();
  });

  it('passes Gmail threading identifiers and RFC reply headers when present', async () => {
    fakeService({
      record: {
        ...baseRecord,
        conversation_id: 'gmail-thread-reply',
        reply_to_internet_message_id: '<incoming@example.com>',
      },
    });
    const result = await sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId });
    expect(result.success).toBe(true);
    const requestBody = mocks.gmailFetch.mock.calls[0][1].body;
    expect(requestBody.threadId).toBe('gmail-thread-reply');
    const mime = Buffer.from(requestBody.raw, 'base64url').toString('utf8');
    expect(mime).toContain('In-Reply-To: <incoming@example.com>');
    expect(mime).toContain('References: <incoming@example.com>');
  });


  it('sanitizes newline injection from MIME subjects before encoding', () => {
    const mime = buildGmailMimeMessage({
      from: 'owner@gmail.com',
      to: 'owner-controlled@example.com',
      subject: 'Cleaning services\r\nBcc: attacker@example.com',
      body: 'Controlled body',
    });
    expect(mime).not.toContain('\r\nBcc: attacker@example.com');
    expect(mime).toContain('Subject: Cleaning services Bcc: attacker@example.com');
  });

  it('prevents duplicate provider attempts before calling Gmail', async () => {
    fakeService({ record: { ...baseRecord, status: 'provider_accepted', provider_attempted_at: new Date().toISOString() } });
    await expect(sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId }))
      .rejects.toMatchObject({ code: 'duplicate_send_prohibited' });
    expect(mocks.gmailFetch).not.toHaveBeenCalled();
  });

  it('rejects sending when the approved sender does not match the authorized Gmail mailbox', async () => {
    fakeService();
    mocks.getValidGmailConnection.mockResolvedValue({
      accessToken: 'google-access-token',
      connection: { id: 'mailbox-1', email: 'different@gmail.com' },
    });
    await expect(sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId }))
      .rejects.toMatchObject({ code: 'mailbox_identity_mismatch' });
    expect(mocks.gmailFetch).not.toHaveBeenCalled();
  });

  it('marks provider rejection as a certain failure without automatic retry', async () => {
    const { updates } = fakeService();
    mocks.gmailFetch.mockRejectedValue(new GmailError('Recipient rejected', 'gmail_request_failed', { status: 400 }));
    await expect(sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId }))
      .rejects.toMatchObject({ code: 'provider_error' });
    expect(updates.some((update) => update.table === 'lead_messages' && update.value.status === 'failed')).toBe(true);
    expect(updates.some((update) => update.table === 'lead_messages' && update.value.status === 'delivery_uncertain')).toBe(false);
  });

  it('marks an uncertain provider outcome as delivery_uncertain', async () => {
    const { updates } = fakeService();
    mocks.gmailFetch.mockRejectedValue(new GmailError('Gmail gateway timeout', 'gmail_request_failed', { status: 502 }));
    await expect(sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId }))
      .rejects.toMatchObject({ code: 'provider_error' });
    expect(updates.some((update) => update.table === 'lead_messages' && update.value.status === 'delivery_uncertain')).toBe(true);
  });

  it('marks revoked Gmail authorization for reconnect when Google returns 401', async () => {
    fakeService();
    mocks.gmailFetch.mockRejectedValue(new GmailError('Unauthorized', 'gmail_request_failed', { status: 401 }));
    await expect(sendApprovedMessage({ accountId: 'account-1', userId: 'user-1', messageRecordId }))
      .rejects.toMatchObject({ code: 'provider_error' });
    expect(mocks.markGmailConnectionRevoked).toHaveBeenCalledWith('account-1', 'mailbox-1');
  });
});
