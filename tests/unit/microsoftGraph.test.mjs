import { beforeEach, describe, expect, it } from 'vitest';
import {
  assertExpectedMicrosoftTenant,
  assertRequiredMicrosoftScopes,
  buildMicrosoftAuthorizationUrl,
  createOAuthState,
  decryptSecret,
  encryptSecret,
  getMicrosoftConfig,
  graphMessagePayload,
  parseOAuthState,
} from '@/lib/server/microsoftGraph';

const keyText = Buffer.alloc(32, 7).toString('base64');

beforeEach(() => {
  process.env.MICROSOFT_CLIENT_ID = 'client-id';
  process.env.MICROSOFT_CLIENT_SECRET = 'server-only-secret';
  process.env.MICROSOFT_TENANT_ID = 'tenant-id';
  process.env.MICROSOFT_REDIRECT_URI = 'http://localhost:3000/api/integrations/microsoft/callback';
  process.env.MICROSOFT_TOKEN_ENCRYPTION_KEY = keyText;
});

describe('Microsoft Graph OAuth security helpers', () => {
  it('requires every server-only configuration value', () => {
    delete process.env.MICROSOFT_CLIENT_SECRET;
    const config = getMicrosoftConfig();
    expect(config.configured).toBe(false);
    expect(config.missing).toContain('MICROSOFT_CLIENT_SECRET');
  });

  it('encrypts and decrypts mailbox tokens', () => {
    const encrypted = encryptSecret('refresh-token-value');
    expect(encrypted).not.toContain('refresh-token-value');
    expect(decryptSecret(encrypted)).toBe('refresh-token-value');
  });

  it('rejects a tampered encrypted token', () => {
    const encrypted = encryptSecret('token');
    const parts = encrypted.split('.');
    parts[3] = parts[3].slice(0, -2) + 'AA';
    expect(() => decryptSecret(parts.join('.'))).toThrow();
  });

  it('creates and validates signed OAuth state', () => {
    const signed = createOAuthState({ state: 'abc', verifier: 'verifier', accountId: 'a', userId: 'u', expiresAt: Date.now() + 1000 });
    expect(parseOAuthState(signed)).toMatchObject({ state: 'abc', verifier: 'verifier' });
    expect(() => parseOAuthState(`${signed}x`)).toThrow();
  });

  it('builds an authorization URL without exposing the client secret', () => {
    const config = getMicrosoftConfig();
    const url = new URL(buildMicrosoftAuthorizationUrl({ state: 'state', codeChallenge: 'challenge' }, config));
    expect(url.searchParams.get('client_id')).toBe('client-id');
    expect(url.searchParams.get('redirect_uri')).toBe(config.redirectUri);
    expect(url.searchParams.get('code_challenge')).toBe('challenge');
    expect(url.searchParams.get('scope')).toContain('Mail.Send');
    expect(url.searchParams.get('scope')).not.toContain('Mail.ReadWrite');
    expect(url.toString()).not.toContain('server-only-secret');
  });

  it('adds Mail.Read only when reply synchronization is explicitly enabled', () => {
    process.env.MICROSOFT_ENABLE_MAIL_READ = 'true';
    const url = new URL(buildMicrosoftAuthorizationUrl({ state: 'state', codeChallenge: 'challenge' }, getMicrosoftConfig()));
    expect(url.searchParams.get('scope')).toContain('Mail.Read');
    expect(url.searchParams.get('scope')).not.toContain('Mail.ReadWrite');
    delete process.env.MICROSOFT_ENABLE_MAIL_READ;
  });

  it('rejects OAuth tokens from an unexpected tenant', () => {
    const tokenFor = (tenant) => `header.${Buffer.from(JSON.stringify({ tid: tenant })).toString('base64url')}.signature`;
    expect(() => assertExpectedMicrosoftTenant({ access_token: tokenFor('tenant-id') })).not.toThrow();
    expect(() => assertExpectedMicrosoftTenant({ access_token: tokenFor('other-tenant') })).toThrow(/tenant/);
  });

  it('verifies required granted delegated scopes without requiring Mail.ReadWrite', () => {
    const granted = 'offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Send';
    expect(() => assertRequiredMicrosoftScopes(granted, { requireMailRead: false })).not.toThrow();
    expect(() => assertRequiredMicrosoftScopes(granted, { requireMailRead: true })).toThrow(/Mail\.Read/);
    expect(() => assertRequiredMicrosoftScopes(`${granted} https://graph.microsoft.com/Mail.Read`, { requireMailRead: true })).not.toThrow();
  });

  it('uses Graph inline fileAttachment JSON for small attachments', () => {
    const payload = graphMessagePayload({
      to: 'prospect@example.com',
      subject: 'Subject',
      body: 'Text body',
      attachments: [{ filename: 'capability.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1') }],
      inReplyTo: '<incoming@example.com>',
    });
    expect(payload.message.body.contentType).toBe('Text');
    expect(payload.message.singleValueExtendedProperties).toEqual([
      { id: 'String 0x1039', value: '<incoming@example.com>' },
      { id: 'String 0x1042', value: '<incoming@example.com>' },
    ]);
    expect(payload.message.attachments[0]).toMatchObject({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: 'capability.pdf',
      contentType: 'application/pdf',
      contentBytes: Buffer.from('%PDF-1').toString('base64'),
    });
  });
});
