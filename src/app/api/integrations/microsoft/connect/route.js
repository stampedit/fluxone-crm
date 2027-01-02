import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import {
  buildMicrosoftAuthorizationUrl,
  createOAuthState,
  createPkceVerifier,
  getMicrosoftConfig,
  getTokenEncryptionKey,
  microsoftOAuthCookie,
} from '@/lib/server/microsoftGraph';

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;

  const config = getMicrosoftConfig();
  if (!config.configured) {
    return NextResponse.json({ error: 'Microsoft 365 integration is not configured.', code: 'not_configured', missing: config.missing }, { status: 503 });
  }

  const state = crypto.randomBytes(32).toString('base64url');
  const { verifier, challenge } = createPkceVerifier();
  const signedState = createOAuthState({
    state,
    verifier,
    accountId: auth.membership.account_id,
    userId: auth.user.id,
    expiresAt: Date.now() + 10 * 60 * 1000,
  }, getTokenEncryptionKey(config));

  const authorizationUrl = buildMicrosoftAuthorizationUrl({ state, codeChallenge: challenge }, config);
  const response = NextResponse.json({ authorizationUrl, expiresIn: 600 });
  response.headers.set('set-cookie', microsoftOAuthCookie(signedState));
  return response;
}
