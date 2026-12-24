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
    graphMessagePayload: vi.fn(() => ({ message: {} })),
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

const request = (body, headers = {}) => new Request('http://localhost/api/send-email', {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const validBody = {
  to: 'prospect@example.com',
  subject: 'Cleaning services',
  body: 'Hello',
  fromName: 'James "MCS" <owner>',
};

const serviceWithResults = (results) => {
  const updates = [];
  const chain = {
    update: vi.fn((value) => { updates.push(value); return chain; }),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    is: vi.fn(() => chain),
    select: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => results.shift() || { data: null, error: null }),
  };
  const service = { from: vi.fn(() => chain) };
  mocks.getServiceSupabase.mockReturnValue(service);
  return { service, updates, chain };
};

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.__fluxoneEmailRateBuckets?.clear();
  process.env.LEGACY_SMTP_ENABLED = 'true';
  process.env.SMTP_USER = 'owner@example.com';
  process.env.SMTP_PASS = 'test-password';
  process.env.SMTP_HOST = 'smtp.office365.com';
  process.env.SMTP_PORT = '587';
  mocks.requireMember.mockResolvedValue(member);
  mocks.getMicrosoftConfig.mockReturnValue({ configured: false, missing: ['MICROSOFT_CLIENT_ID'] });
  mocks.sendMail.mockResolvedValue({ messageId: 'mock-message-id' });
  mocks.createTransport.mockReturnValue({ sendMail: mocks.sendMail });
});

describe('send-email route security and attachments', () => {
  it('returns the authorization response without reading or sending email', async () => {
    mocks.requireMember.mockResolvedValue({ response: new Response('no', { status: 401 }) });
    const res = await POST(request(validBody));
    expect(res.status).toBe(401);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('is disabled unless legacy SMTP is explicitly enabled', async () => {
    delete process.env.LEGACY_SMTP_ENABLED;
    const res = await POST(request(validBody));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('sending_disabled');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('sends a valid attachment through the mocked provider with decoded content', async () => {
    const res = await POST(request({ ...validBody, attachments: [validPdf] }));
    expect(res.status).toBe(200);
    expect(mocks.sendMail).toHaveBeenCalledOnce();
    const message = mocks.sendMail.mock.calls[0][0];
    expect(message.attachments).toHaveLength(1);
    expect(message.attachments[0].filename).toBe('capability.pdf');
    expect(message.attachments[0].contentType).toBe('application/pdf');
    expect(Buffer.isBuffer(message.attachments[0].content)).toBe(true);
    expect(message.attachments[0].content.toString()).toBe('%PDF-1.4 test');
    expect((await res.json()).attachmentCount).toBe(1);
  });

  it('does not allow sender account spoofing', async () => {
    await POST(request(validBody));
    const message = mocks.sendMail.mock.calls[0][0];
    expect(message.from).toBe('"James MCS owner" <owner@example.com>');
    expect(message.replyTo).toBe('owner@example.com');
  });

  it.each([
    ['multiple recipients', { to: 'one@example.com,two@example.com' }],
    ['a newline subject', { subject: 'bad\r\nsubject' }],
    ['malformed JSON', '{"bad"', true],
  ])('rejects %s', async (_name, override, raw = false) => {
    const body = raw ? override : { ...validBody, ...override };
    const res = await POST(request(body));
    expect([400, 413]).toContain(res.status);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid base64', { ...validPdf, content: 'not base64!!' }],
    ['size mismatch', { ...validPdf, size: 1 }],
    ['wrong MIME type', { ...validPdf, contentType: 'application/octet-stream' }],
    ['an executable', { ...validPdf, filename: 'installer.exe' }],
    ['spoofed PDF bytes', { ...validPdf, content: Buffer.from('plain').toString('base64'), size: 5 }],
  ])('rejects %s', async (_name, attachment) => {
    const res = await POST(request({ ...validBody, attachments: [attachment] }));
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe('invalid_attachment');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('sanitizes optional HTML before sending', async () => {
    await POST(request({ ...validBody, html: '<p>Hello</p><script>alert(1)</script><a href="javascript:alert(1)">bad</a>' }));
    const message = mocks.sendMail.mock.calls[0][0];
    expect(message.html).toContain('<p>Hello</p>');
    expect(message.html).not.toContain('script');
    expect(message.html).not.toContain('javascript:');
  });

  it('rejects requests above the deployment-safe body limit', async () => {
    const res = await POST(request(validBody, { 'content-length': String(5 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('claims a durable record and marks it provider_accepted after provider success', async () => {
    const messageRecordId = '123e4567-e89b-42d3-a456-426614174000';
    const { updates } = serviceWithResults([
      { data: { id: messageRecordId, status: 'sending' }, error: null },
      { data: { id: messageRecordId, status: 'provider_accepted' }, error: null },
    ]);

    const res = await POST(request({ ...validBody, messageRecordId }));
    expect(res.status).toBe(200);
    expect(mocks.sendMail).toHaveBeenCalledOnce();
    expect(updates[0].status).toBe('sending');
    expect(updates[0].send_attempt_id).toBeTruthy();
    expect(updates[0].provider_attempted_at).toBeTruthy();
    expect(updates[1].status).toBe('provider_accepted');
    expect(updates[1].provider).toBe('legacy_smtp');
    expect(updates[1].provider_message_id).toBe('mock-message-id');
    expect((await res.json()).messageRecord.status).toBe('provider_accepted');
  });

  it('refuses a second send after a durable provider attempt exists', async () => {
    const messageRecordId = '123e4567-e89b-42d3-a456-426614174001';
    serviceWithResults([
      { data: null, error: null },
      { data: { status: 'provider_accepted' }, error: null },
    ]);

    const res = await POST(request({ ...validBody, messageRecordId }));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('duplicate_send_prohibited');
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('records delivery_uncertain when the provider outcome is ambiguous', async () => {
    const messageRecordId = '123e4567-e89b-42d3-a456-426614174002';
    const { updates } = serviceWithResults([
      { data: { id: messageRecordId, status: 'sending' }, error: null },
      { data: { id: messageRecordId, status: 'delivery_uncertain' }, error: null },
    ]);
    mocks.sendMail.mockRejectedValue(new TypeError('network timeout'));

    const res = await POST(request({ ...validBody, messageRecordId }));
    expect(res.status).toBe(502);
    expect(updates[1].status).toBe('delivery_uncertain');
    expect(updates[1].provider).toBe('legacy_smtp');
  });

  it('reports provider acceptance as uncertain if the accepted state cannot be persisted', async () => {
    const messageRecordId = '123e4567-e89b-42d3-a456-426614174003';
    const { updates } = serviceWithResults([
      { data: { id: messageRecordId, status: 'sending' }, error: null },
      { data: null, error: { message: 'database unavailable' } },
      { data: { id: messageRecordId, status: 'delivery_uncertain' }, error: null },
    ]);

    const res = await POST(request({ ...validBody, messageRecordId }));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe('delivery_uncertain');
    expect(body.providerAccepted).toBe(true);
    expect(updates[2].status).toBe('delivery_uncertain');
  });
});
