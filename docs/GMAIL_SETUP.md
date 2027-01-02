# FluxOne Gmail / Google Workspace setup

This guide configures Gmail as the recommended FluxOne email provider without disabling two-factor authentication or using basic password authentication. Microsoft 365 remains an optional alternative provider.

## Scopes FluxOne requests

FluxOne uses the minimum scopes needed for the enabled features:

- `openid`, `email`, `profile` — verify the authorized Google account identity.
- `https://www.googleapis.com/auth/gmail.send` — send only owner-approved messages as the connected mailbox. Google classifies this as a sensitive scope.
- `https://www.googleapis.com/auth/gmail.readonly` — optional; read enough mailbox data to synchronize replies. Google classifies this as a restricted scope.

FluxOne does **not** request `gmail.modify`, full mailbox access, permanent deletion, or unrestricted mailbox management access.

## Exact redirect URIs

Register these exact URIs in the Google OAuth Web client:

```text
http://localhost:3000/api/integrations/gmail/callback
https://flux-git-integration-fluxone-v2-phase-b-stampedit.vercel.app/api/integrations/gmail/callback
https://flux-two-xi.vercel.app/api/integrations/gmail/callback
```

The final production callback is `https://flux-two-xi.vercel.app/api/integrations/gmail/callback`. Authorized JavaScript origins are not required for this server-side authorization-code flow.

## Google Cloud setup

1. Open [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a dedicated project such as `FluxOne Email`.
3. Open **APIs & Services → Library**.
4. Enable **Gmail API**.
5. Open **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Branding** in newer consoles).
6. Choose **External** unless every mailbox will belong to the same Google Workspace organization and you intentionally want an internal app.
7. Configure:
   - App name: `FluxOne`
   - User support email: your email
   - Developer contact email: your email
   - Accurate non-sensitive description, for example: “FluxOne sends owner-approved business outreach and synchronizes replies for review.”
8. In **Audience/Test users**, add `minorcleaningservicellc@gmail.com` and any other owner-controlled Google test accounts. Testing mode supports a limited test-user list.
9. Open **APIs & Services → Credentials**.
10. Create **OAuth client ID → Web application**.
11. Add the exact redirect URIs listed above.
12. Copy the client ID and client secret into server-only environment variables. Never commit them or expose them in browser variables.

## Server-only environment variables

Local `.env.local` example:

```env
GOOGLE_CLIENT_ID=paste_oauth_client_id
GOOGLE_CLIENT_SECRET=paste_oauth_client_secret
GOOGLE_REDIRECT_URI=http://localhost:3000/api/integrations/gmail/callback
GOOGLE_ALLOWED_MAILBOX=minorcleaningservicellc@gmail.com
GMAIL_ENABLE_REPLY_SYNC=true
MAILBOX_TOKEN_ENCRYPTION_KEY=use_a_32_byte_random_secret
```

For the current protected staging deployment, use the staging redirect instead:

```env
GOOGLE_REDIRECT_URI=https://flux-git-integration-fluxone-v2-phase-b-stampedit.vercel.app/api/integrations/gmail/callback
```

For production, use:

```env
GOOGLE_REDIRECT_URI=https://flux-two-xi.vercel.app/api/integrations/gmail/callback
```

`MICROSOFT_TOKEN_ENCRYPTION_KEY` remains supported as a backward-compatible fallback, but new configuration should use `MAILBOX_TOKEN_ENCRYPTION_KEY` because it protects both Gmail and Microsoft mailbox tokens.

## Testing-mode limitations

When the OAuth consent screen is external and remains in **Testing** publishing status:

- Only listed test users can authorize the app.
- Refresh tokens for Gmail scopes expire after approximately 7 days, requiring reconnect.
- Users may see an unverified-app warning.
- This mode is appropriate for controlled staging verification, not public commercial distribution.

## Verification, restricted scopes and cost implications

- `gmail.send` is sensitive; `gmail.readonly` is restricted.
- Before public distribution, Google OAuth verification is required for sensitive/restricted scopes.
- Restricted-scope verification can require additional review and, because FluxOne stores limited reply metadata on servers, may require a security assessment.
- Google does not publish one universal fixed cost for that assessment; cost and duration depend on the required assessment path and assessor. Do not purchase or start a paid assessment without explicit owner approval.
- If reply synchronization is not needed initially, set `GMAIL_ENABLE_REPLY_SYNC=false` and omit `gmail.readonly`; sending can then use the smaller sensitive-scope surface.

## Runtime behavior implemented in FluxOne

- Authorization-code flow with PKCE.
- Signed, expiring, HTTP-only OAuth state cookie.
- Verified Google account identity and optional exact mailbox allowlist.
- Access and refresh tokens encrypted at rest.
- Automatic access-token renewal with refresh-token rotation preservation.
- Expired/revoked authorization marks the mailbox as needing reconnect.
- Explicit preferred-provider selection; FluxOne does not silently switch sender identity.
- Gmail send responses store provider message and thread IDs.
- Reply synchronization ignores outgoing/sent messages and only persists messages correlated to FluxOne outreach.
- Uncertain delivery outcomes are not automatically retried.
