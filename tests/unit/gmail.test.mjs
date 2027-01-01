import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertRequiredGmailScopes,
  buildGmailAuthorizationUrl,
  buildGmailMimeMessage,
  getGmailConfig,
  gmailSendPayload,
  GMAIL_READONLY_SCOPE,
  GMAIL_SEND_SCOPE,
  refreshGmailToken,
} from '@/lib/server/gmail';
import { normalizeGmailMessage } from '@/lib/server/replySync';

const keyText = Buffer.alloc(32, 9).toString('base64');

beforeEach(() => {
  process.env.GOOGLE_CLIENT_ID = 'google-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'google-server-only-secret';
  process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/api/integrations/gmail/callback';
  process.env.MICROSOFT_TOKEN_ENCRYPTION_KEY = keyText;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
  delete process.env.GMAIL_ENABLE_REPLY_SYNC;
  vi.unstubAllGlobals();
});

describe('Gmail OAuth security helpers', () => {
  it('requires every server-only Google configuration value', () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    const config = getGmailConfig();
    expect(config.configured).toBe(false);
    expect(config.missing).toContain('GOOGLE_CLIENT_SECRET');
  });

  it('builds an authorization URL with PKCE, offline access and no client secret', () => {
    const url = new URL(buildGmailAuthorizationUrl({ state: 'state', codeChallenge: 'challenge' }, getGmailConfig()));
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('client_id')).toBe('google-client-id');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/integrations/gmail/callback');
    expect(url.searchParams.get('code_challenge')).toBe('challenge');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('scope')).toContain(GMAIL_SEND_SCOPE);
    expect(url.searchParams.get('scope')).not.toContain(GMAIL_READONLY_SCOPE);
    expect(url.toString()).not.toContain('google-server-only-secret');
  });

  it('requests Gmail readonly only when reply synchronization is explicitly enabled', () => {
    process.env.GMAIL_ENABLE_REPLY_SYNC = 'true';
    const url = new URL(buildGmailAuthorizationUrl({ state: 'state', codeChallenge: 'challenge' }, getGmailConfig()));
    expect(url.searchParams.get('scope')).toContain(GMAIL_READONLY_SCOPE);
    expect(url.searchParams.get('scope')).not.toContain('gmail.modify');
  });

  it('verifies exact granted Google scopes', () => {
    const sendOnly = `openid email profile ${GMAIL_SEND_SCOPE}`;
    expect(() => assertRequiredGmailScopes(sendOnly, { requireReplySync: false })).not.toThrow();
    expect(() => assertRequiredGmailScopes(sendOnly, { requireReplySync: true })).toThrow(/permission/);
    expect(() => assertRequiredGmailScopes(`${sendOnly} ${GMAIL_READONLY_SCOPE}`, { requireReplySync: true })).not.toThrow();
  });

  it('accepts Google normalized userinfo scope URLs after consent', () => {
    const normalized = `openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile ${GMAIL_SEND_SCOPE} ${GMAIL_READONLY_SCOPE}`;
    expect(() => assertRequiredGmailScopes(normalized, { requireReplySync: true })).not.toThrow();
  });

  it('uses OAuth refresh-token grant renewal without exposing the secret in a URL', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ access_token: 'new-access', expires_in: 3600 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await refreshGmailToken('refresh-token', getGmailConfig());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(init.method).toBe('POST');
    expect(init.body.get('grant_type')).toBe('refresh_token');
    expect(init.body.get('refresh_token')).toBe('refresh-token');
    expect(init.body.get('client_id')).toBe('google-client-id');
  });
});

describe('Gmail MIME sending payload', () => {
  it('builds a multipart message with text, HTML and a PDF attachment', () => {
    const pdf = Buffer.from('%PDF-1.4 test');
    const mime = buildGmailMimeMessage({
      from: 'owner@gmail.com',
      to: 'owner-controlled@example.com',
      subject: 'Controlled test',
      body: 'Plain body',
      html: '<p>HTML body</p>',
      attachments: [{ filename: 'controlled.pdf', contentType: 'application/pdf', content: pdf }],
    });
    expect(mime).toContain('From: owner@gmail.com');
    expect(mime).toContain('To: owner-controlled@example.com');
    expect(mime).toContain('Subject: Controlled test');
    expect(mime).toContain('multipart/alternative');
    expect(mime).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(mime).toContain('Content-Type: text/html; charset="UTF-8"');
    expect(mime).toContain('Content-Type: application/pdf; name="controlled.pdf"');
    expect(mime).toContain(pdf.toString('base64'));
  });

  it('encodes the MIME message as Gmail raw base64url', () => {
    const payload = gmailSendPayload({
      from: 'owner@gmail.com',
      to: 'owner-controlled@example.com',
      subject: 'Hello',
      body: 'Body',
      attachments: [],
    });
    const decoded = Buffer.from(payload.raw, 'base64url').toString('utf8');
    expect(decoded).toContain('Subject: Hello');
    expect(decoded).toContain(Buffer.from('Body', 'utf8').toString('base64'));
  });

  it('removes newline header injection from recipient and subject', () => {
    const mime = buildGmailMimeMessage({
      from: 'owner@gmail.com',
      to: 'safe@example.com\r\nBcc: attacker@example.com',
      subject: 'Hello\r\nBcc: attacker@example.com',
      body: 'Body',
    });
    expect(mime).not.toContain('\r\nBcc: attacker@example.com');
  });
});

describe('Gmail reply normalization', () => {
  it('normalizes Gmail metadata for existing correlation and classification logic', () => {
    const normalized = normalizeGmailMessage({
      id: 'gmail-message-1',
      threadId: 'thread-1',
      internalDate: '1768000000000',
      snippet: 'Yes, we are interested. Please call me.',
      labelIds: ['INBOX'],
      payload: {
        headers: [
          { name: 'Subject', value: 'Re: Cleaning services' },
          { name: 'From', value: 'Prospect <prospect@example.com>' },
          { name: 'To', value: 'owner@gmail.com' },
          { name: 'Message-ID', value: '<message@example.com>' },
        ],
      },
    });
    expect(normalized.conversationId).toBe('thread-1');
    expect(normalized.internetMessageId).toBe('<message@example.com>');
    expect(normalized.from.emailAddress.address).toBe('prospect@example.com');
    expect(normalized.from.emailAddress.name).toBe('Prospect');
    expect(normalized.toRecipients[0].emailAddress.address).toBe('owner@gmail.com');
  });
});
