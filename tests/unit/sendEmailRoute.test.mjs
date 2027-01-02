import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  class MicrosoftGraphError extends Error {
    constructor(message, code = 'microsoft_graph_error', details = {}) {
      super(message);
      this.name = 'MicrosoftGraphError';
      this.code = code;
      this.status = details.status;
      this.graphCode = details.graphCode;
    }
  }
  return {
    sendMail: vi.fn(),
    createTransport: vi.fn(),
    requireMember: vi.fn(),
    getMicrosoftConfig: vi.fn(),
    getServiceSupabase: vi.fn(),
    getValidMicrosoftConnection: vi.fn(),
    graphFetch: vi.fn(),
    graphMessagePayload: vi.fn((input) => ({ message: { mocked: true, input } })),
    MicrosoftGraphError,
  };
});

vi.mock('nodemailer', () => ({
  default: { createTransport: mocks.createTransport },
}));

vi.mock('@/lib/server/auth', () => ({
  requireMember: mocks.requireMember,
}));

vi.mock('@/lib/server/microsoftGraph', () => ({
  getMicrosoftConfig: mocks.getMicrosoftConfig,
  getServiceSupabase: mocks.getServiceSupabase,
  getValidMicrosoftConnection: mocks.getValidMicrosoftConnection,
  graphFetch: mocks.graphFetch,
  graphMessagePayload: mocks.graphMessagePayload,
  MicrosoftGraphError: mocks.MicrosoftGraphError,
}));

import { POST } from '@/app/api/send-email/route';

const messageRecordId = '123e4567-e89b-42d3-a456-426614174000';
const pdfContent = Buffer.from('%PDF-1.4 test').toString('base64');
const validPdf = {
  filename: 'capability.pdf',
  contentType: 'application/pdf',
  content: pdfContent,
  size: Buffer.from(pdfContent, 'base64').length,
};
const member = {
  user: { id: 'user-1' },
  membership: { account_id: 'account-1', role: 'admin' },
};
const baseRecord = {
  id: messageRecordId,
  account_id: 'account-1',
  recipient_email: 'prospect@example.com',
  sender_email: 'owner@example.com',
  subject: 'Cleaning services',
  body: 'Hello',
  html_body: null,
  status: 'approved',
  approved_at: new Date().toISOString(),
  approved_by: 'user-1',
  approval_fingerprint: 'approved-fingerprint',
  direction: 'outbound',
  provider_attempted_at: null,
  sent_at: null,
};

const request = (body, headers = {}) => new Request('http://localhost/api/send-email', {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const fakeService = ({
  record = baseRecord,
  attachments = [],
  claimRecord = null,
  updateResults = [],
  rpcError = null,
} = {}) => {
  const updates = [];
  const service = {
    rpc: vi.fn(async () => ({ data: claimRecord === null ? record : claimRecord, error: rpcError })),
    from: vi.fn((table) => {
      const chain = {
        table,
        update: vi.fn((value) => { updates.push(value); return chain; }),
        eq: vi.fn(() => chain),
        is: vi.fn(() => chain),
        in: vi.fn(() => chain),
        order: vi.fn(async () => ({ data: attachments.map((attachment) => ({
          filename: attachment.filename,
          content_type: attachment.contentType,
          size_bytes: attachment.size,
          content_base64: attachment.content,
        })), error: null })),
        select: vi.fn(() => chain),
        maybeSingle: vi.fn(async () => {
          if (updates.length) return updateResults.shift() || { data: { ...record, ...updates[updates.length - 1] }, error: null };
          return { data: record, error: null };
        }),
      };
      return chain;
    }),
  };
  mocks.getServiceSupabase.mockReturnValue(service);
  return { service, updates };
};

const durableBody = { messageRecordId };

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.__fluxoneEmailRateBuckets?.clear();
  process.env.LEGACY_SMTP_ENABLED = 'true';
  process.env.OUTREACH_APPROVED_TEST_RECIPIENTS = 'prospect@example.com';
  delete process.env.OUTREACH_LIVE_SENDING_ENABLED;
  process.env.SMTP_USER = 'owner@example.com';
  process.env.SMTP_PASS = 'test-password';
  process.env.SMTP_HOST = 'smtp.office365.com';
  process.env.SMTP_PORT = '587';
  mocks.requireMember.mockResolvedValue(member);
  mocks.getMicrosoftConfig.mockReturnValue({ configured: false, missing: ['MICROSOFT_CLIENT_ID'] });
  mocks.sendMail.mockResolvedValue({ messageId: 'mock-message-id' });
  mocks.createTransport.mockReturnValue({ sendMail: mocks.sendMail });
});

describe('send-email route security and durable controlled sending', () => {
  it('returns the authorization response without reading or sending email', async () => {
    mocks.requireMember.mockResolvedValue({ response: new Response('no', { status: 401 }) });
    const res = await POST(request(durableBody));
    expect(res.status).toBe(401);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('requires a durable approved record and never trusts request-body content', async () => {
    const res = await POST(request({ to: 'attacker@example.com', subject: 'spoof', body: 'spoof' }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('durable_record_required');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('is disabled unless legacy SMTP is explicitly enabled', async () => {
    delete process.env.LEGACY_SMTP_ENABLED;
    fakeService();
    const res = await POST(request(durableBody));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('sending_disabled');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('rejects unapproved durable messages', async () => {
    fakeService({ record: { ...baseRecord, status: 'draft', approved_by: null } });
    const res = await POST(request(durableBody));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('message_not_approved');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('rejects non-allowlisted recipients while live sending is disabled', async () => {
    process.env.OUTREACH_APPROVED_TEST_RECIPIENTS = '';
    fakeService();
    const res = await POST(request(durableBody));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('live_sending_disabled');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('sends persisted attachments through the mocked provider with decoded content', async () => {
    fakeService({ attachments: [validPdf] });
    const res = await POST(request({ ...durableBody, attachments: [{ filename: 'ignored.exe' }] }));
    expect(res.status).toBe(200);
    expect(mocks.sendMail).toHaveBeenCalledOnce();
    const message = mocks.sendMail.mock.calls[0][0];
    expect(message.to).toBe('prospect@example.com');
    expect(message.subject).toBe('Cleaning services');
    expect(message.text).toBe('Hello');
    expect(message.attachments).toHaveLength(1);
    expect(message.attachments[0].filename).toBe('capability.pdf');
    expect(message.attachments[0].contentType).toBe('application/pdf');
    expect(Buffer.isBuffer(message.attachments[0].content)).toBe(true);
    expect(message.attachments[0].content.toString()).toBe('%PDF-1.4 test');
    expect((await res.json()).attachmentCount).toBe(1);
  });

  it('uses the configured mailbox identity instead of sender spoofing', async () => {
    fakeService({ record: { ...baseRecord, sender_email: 'spoofed@example.com' } });
    await POST(request(durableBody));
    const message = mocks.sendMail.mock.calls[0][0];
    expect(message.from).toBe('"Minor Cleaning Service" <owner@example.com>');
    expect(message.replyTo).toBe('owner@example.com');
  });

  it.each([
    ['invalid base64', { ...validPdf, content: 'not base64!!' }],
    ['size mismatch', { ...validPdf, size: 1 }],
    ['wrong MIME type', { ...validPdf, contentType: 'application/octet-stream' }],
    ['an executable', { ...validPdf, filename: 'installer.exe' }],
    ['spoofed PDF bytes', { ...validPdf, content: Buffer.from('plain').toString('base64'), size: 5 }],
  ])('rejects persisted %s before claiming', async (_name, attachment) => {
    fakeService({ attachments: [attachment] });
    const res = await POST(request(durableBody));
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe('invalid_attachment');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('sanitizes persisted HTML before sending', async () => {
    fakeService({ record: { ...baseRecord, html_body: '<p>Hello</p><script>alert(1)</script><a href="javascript:alert(1)">bad</a>' } });
    await POST(request(durableBody));
    const message = mocks.sendMail.mock.calls[0][0];
    expect(message.html).toContain('<p>Hello</p>');
    expect(message.html).not.toContain('script');
    expect(message.html).not.toContain('javascript:');
  });

  it('rejects requests above the deployment-safe body limit', async () => {
    const res = await POST(request(durableBody, { 'content-length': String(5 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('claims a durable record and marks it provider_accepted after provider success', async () => {
    const { updates } = fakeService({
      claimRecord: { ...baseRecord, status: 'sending' },
      updateResults: [{ data: { ...baseRecord, status: 'provider_accepted' }, error: null }],
    });
    const res = await POST(request(durableBody));
    expect(res.status).toBe(200);
    expect(mocks.sendMail).toHaveBeenCalledOnce();
    expect(updates[0].status).toBe('provider_accepted');
    expect(updates[0].provider).toBe('legacy_smtp');
    expect(updates[0].provider_message_id).toBe('mock-message-id');
    expect((await res.json()).messageRecord.status).toBe('provider_accepted');
  });

  it('refuses a second send after a durable provider attempt exists', async () => {
    fakeService({ record: { ...baseRecord, status: 'provider_accepted', provider_attempted_at: new Date().toISOString() } });
    const res = await POST(request(durableBody));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('duplicate_send_prohibited');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('records delivery_uncertain when the provider outcome is ambiguous', async () => {
    const { updates } = fakeService({ claimRecord: { ...baseRecord, status: 'sending' } });
    mocks.sendMail.mockRejectedValue(new TypeError('network timeout'));
    const res = await POST(request(durableBody));
    expect(res.status).toBe(502);
    expect(updates[0].status).toBe('delivery_uncertain');
    expect(updates[0].provider).toBe('legacy_smtp');
  });

  it('reports provider acceptance as uncertain if the accepted state cannot be persisted', async () => {
    const { updates } = fakeService({
      claimRecord: { ...baseRecord, status: 'sending' },
      updateResults: [
        { data: null, error: { message: 'database unavailable' } },
        { data: { ...baseRecord, status: 'delivery_uncertain' }, error: null },
      ],
    });
    const res = await POST(request(durableBody));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('delivery_uncertain');
    expect(body.providerAccepted).toBe(true);
    expect(updates[1].status).toBe('delivery_uncertain');
  });
});
