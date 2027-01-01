'use client';

import { useEffect, useMemo, useState } from 'react';
import AuthGuard from '@/components/AuthGuard';
import Navigation from '@/components/Navigation';
import { authFetch } from '@/lib/apiClient';
import { getCurrentUser } from '@/services/authService';

const scopeLabels = {
  offline_access: 'Keep the mailbox connected with token renewal',
  openid: 'Verify the Google account identity',
  email: 'Read the authorized Google email address',
  profile: 'Read the authorized Google display name',
  'https://www.googleapis.com/auth/gmail.send': 'Send owner-approved outreach as the connected Gmail mailbox',
  'https://www.googleapis.com/auth/gmail.readonly': 'Read only enough mailbox data to synchronize outreach replies',
  'https://graph.microsoft.com/User.Read': 'Read the connected mailbox identity',
  'https://graph.microsoft.com/Mail.Send': 'Send approved outreach as the connected mailbox',
  'https://graph.microsoft.com/Mail.Read': 'Read only enough mailbox data to synchronize outreach replies',
};

const providerCopy = {
  gmail: {
    title: 'Gmail / Google Workspace',
    logo: 'G',
    badge: 'Recommended',
    description: 'Primary provider for personal Gmail and Google Workspace mailboxes using secure Google OAuth.',
  },
  microsoft: {
    title: 'Microsoft 365 / Outlook',
    logo: 'M',
    badge: 'Alternative',
    description: 'Optional Microsoft Graph provider for Outlook and Microsoft 365 business mailboxes.',
  },
};

function statusBadge(status) {
  if (status?.connected) return <span className="badge badge-success">Connected</span>;
  if (status?.status === 'expired' || status?.status === 'error') return <span className="badge badge-danger">Needs attention</span>;
  return <span className="badge badge-gray">Disconnected</span>;
}

const scopeName = (scope) => scope
  .replace('https://graph.microsoft.com/', '')
  .replace('https://www.googleapis.com/auth/', '');

export default function IntegrationsPage() {
  const [providers, setProviders] = useState({ gmail: null, microsoft: null });
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState('');
  const [notice, setNotice] = useState(null);
  const [testRecipient, setTestRecipient] = useState('');
  const [preparingTest, setPreparingTest] = useState(false);
  const user = getCurrentUser();
  const isAdmin = user?.role === 'admin';

  const loadStatus = async () => {
    try {
      const [gmailResponse, microsoftResponse] = await Promise.all([
        authFetch('/api/integrations/gmail/status'),
        authFetch('/api/integrations/microsoft/status'),
      ]);
      const [gmail, microsoft] = await Promise.all([gmailResponse.json(), microsoftResponse.json()]);
      setProviders({
        gmail: gmailResponse.ok ? gmail : { ...gmail, status: 'error' },
        microsoft: microsoftResponse.ok ? microsoft : { ...microsoft, status: 'error' },
      });
    } catch (error) {
      setNotice({ type: 'error', text: error.message || 'Could not load mailbox integrations.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    window.setTimeout(() => {
      for (const provider of ['gmail', 'microsoft']) {
        if (params.get(provider) === 'connected') {
          setNotice({ type: 'success', text: `${providerCopy[provider].title} connected successfully.` });
        } else if (params.get(provider) === 'error') {
          setNotice({ type: 'error', text: `${providerCopy[provider].title} connection failed (${params.get('reason') || 'unknown reason'}).` });
        }
      }
    }, 0);
    const frame = window.requestAnimationFrame(() => loadStatus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const providerList = useMemo(() => ['gmail', 'microsoft'].map((provider) => ({ provider, ...(providers[provider] || {}) })), [providers]);
  const selectedProvider = useMemo(() => {
    const primary = providerList.find((provider) => provider.isPrimary);
    if (primary) return primary.connected ? primary : null;
    const connected = providerList.filter((provider) => provider.connected);
    return connected.length === 1 ? connected[0] : null;
  }, [providerList]);
  const connectedCount = providerList.filter((provider) => provider.connected).length;
  const expiredPrimary = providerList.find((provider) => provider.isPrimary && !provider.connected);

  const connect = async (provider) => {
    setWorking(`${provider}:connect`);
    setNotice(null);
    try {
      const response = await authFetch(`/api/integrations/${provider}/connect`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `${providerCopy[provider].title} sign-in could not be started.`);
      window.location.assign(data.authorizationUrl);
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
      setWorking('');
    }
  };

  const disconnect = async (provider) => {
    if (!window.confirm(`Disconnect the ${providerCopy[provider].title} mailbox? Sending from it will be disabled until it is reconnected.`)) return;
    setWorking(`${provider}:disconnect`);
    try {
      const response = await authFetch(`/api/integrations/${provider}/disconnect`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Could not disconnect ${providerCopy[provider].title}.`);
      setNotice({ type: 'success', text: `${providerCopy[provider].title} disconnected.` });
      await loadStatus();
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
    } finally {
      setWorking('');
    }
  };

  const makePrimary = async (provider) => {
    setWorking(`${provider}:primary`);
    setNotice(null);
    try {
      const response = await authFetch('/api/integrations/mailbox/primary', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not select that provider.');
      setNotice({ type: 'success', text: `${providerCopy[provider].title} is now the explicit sending provider.` });
      await loadStatus();
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
    } finally {
      setWorking('');
    }
  };

  const prepareControlledTest = async () => {
    setPreparingTest(true);
    setNotice(null);
    try {
      const response = await authFetch('/api/outreach/test-message/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recipientEmail: testRecipient }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'The controlled test draft could not be prepared.');
      setNotice({ type: 'success', text: `${data.alreadyExists ? 'Existing controlled test draft found.' : 'Controlled test draft prepared.'} Review the exact recipient, subject, body and attachment in Autopilot before approving it.` });
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
    } finally {
      setPreparingTest(false);
    }
  };

  const renderProviderCard = (providerState) => {
    const provider = providerState.provider;
    const copy = providerCopy[provider];
    const busy = working.startsWith(`${provider}:`);
    const scopes = providerState.scopes?.length ? providerState.scopes : [];
    return (
      <div className="card integration-card" key={provider}>
        <div className="integration-card-header">
          <div className="integration-brand">
            <span className="integration-logo">{copy.logo}</span>
            <div>
              <h2>{copy.title}</h2>
              <p>{copy.description}</p>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <span className="badge badge-gray">{copy.badge}</span>
            {providerState.isPrimary && <span className="badge badge-success">Preferred sender</span>}
            {statusBadge(providerState)}
          </div>
        </div>

        <div className="integration-card-body">
          {loading ? (
            <p className="integration-muted">Loading mailbox status...</p>
          ) : (
            <>
              <div className="integration-detail-grid">
                <div>
                  <span>Mailbox</span>
                  <strong>{providerState.email || 'Not connected'}</strong>
                </div>
                <div>
                  <span>Connection status</span>
                  <strong>{providerState.status || 'disconnected'}</strong>
                </div>
                <div>
                  <span>Token renewal</span>
                  <strong>{providerState.expiresAt ? new Date(providerState.expiresAt).toLocaleString() : 'Not available'}</strong>
                </div>
                <div>
                  <span>Reply monitoring</span>
                  <strong>{providerState.connected ? (providerState.replySyncEnabled || providerState.mailReadEnabled ? 'Enabled' : 'Send only') : 'Disconnected'}</strong>
                </div>
                <div>
                  <span>Last synchronization</span>
                  <strong>{providerState.lastSyncAt ? new Date(providerState.lastSyncAt).toLocaleString() : 'Never'}</strong>
                </div>
                <div>
                  <span>Provider configuration</span>
                  <strong>{providerState.configured ? 'Configured' : 'Not configured'}</strong>
                </div>
              </div>

              {!providerState.configured && (
                <div className="integration-warning">
                  <strong>Server setup is incomplete.</strong>
                  <p>Missing server-only values: {(providerState.missing || []).join(', ') || 'unknown'}.</p>
                  <p>Configure these in the server environment only. Never paste client secrets into chat, GitHub or browser storage.</p>
                </div>
              )}

              {Boolean(scopes.length) && (
                <div className="integration-permissions">
                  <h3>Requested permissions</h3>
                  {scopes.map((scope) => (
                    <div key={scope}>
                      <strong>{scopeName(scope)}</strong>
                      <span>{scopeLabels[scope] || 'Provider access approved during connection'}</span>
                    </div>
                  ))}
                </div>
              )}

              {providerState.error && <p className="integration-error">{providerState.error}</p>}

              <div className="integration-actions">
                {providerState.connected ? (
                  <>
                    {!providerState.isPrimary && (
                      <button type="button" className="btn btn-primary" onClick={() => makePrimary(provider)} disabled={!isAdmin || busy}>
                        {working === `${provider}:primary` ? 'Selecting...' : 'Use as preferred sender'}
                      </button>
                    )}
                    <button type="button" className="btn btn-secondary" onClick={() => connect(provider)} disabled={!isAdmin || busy || !providerState.configured}>
                      {working === `${provider}:connect` ? 'Opening...' : 'Reconnect mailbox'}
                    </button>
                    <button type="button" className="btn btn-outline integration-disconnect" onClick={() => disconnect(provider)} disabled={!isAdmin || busy}>
                      {working === `${provider}:disconnect` ? 'Disconnecting...' : 'Disconnect'}
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn-primary" onClick={() => connect(provider)} disabled={!isAdmin || busy || !providerState.configured}>
                    {working === `${provider}:connect` ? 'Opening sign-in...' : `Connect ${provider === 'gmail' ? 'Gmail' : 'Microsoft 365'}`}
                  </button>
                )}
                {!isAdmin && <span className="integration-muted">Only workspace admins can change mailbox connections.</span>}
              </div>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <AuthGuard>
      <div className="crm-layout">
        <Navigation />
        <div className="crm-main">
          <div className="crm-content integrations-page">
            <div className="page-header">
              <h1 className="page-title">Integrations</h1>
              <p className="page-subtitle">Choose exactly one trusted mailbox provider for approved FluxOne outreach.</p>
            </div>

            {notice && <div className={`message-notice message-notice-${notice.type}`}>{notice.text}</div>}

            {connectedCount > 1 && !selectedProvider && (
              <div className="integration-warning">
                <strong>Choose a preferred sender before outreach.</strong>
                <p>Multiple mailboxes are connected, but FluxOne will not silently switch sender identity. Select “Use as preferred sender” on the mailbox you want approved outreach to use.</p>
              </div>
            )}
            {expiredPrimary && (
              <div className="integration-warning">
                <strong>The preferred mailbox needs attention.</strong>
                <p>FluxOne will not fall back to another mailbox automatically. Reconnect {providerCopy[expiredPrimary.provider].title} or explicitly choose another connected provider.</p>
              </div>
            )}

            {providerList.map(renderProviderCard)}

            <div className="card integration-setup-card">
              <div className="card-body">
                <h2>Controlled mailbox verification</h2>
                <p className="integration-muted">Prepare one draft addressed only to an owner-controlled recipient listed in the server allowlist. This does not send email.</p>
                <p className="integration-muted">Selected sender: <strong>{selectedProvider?.email || 'No usable provider selected'}</strong></p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
                  <input
                    type="email"
                    className="form-input"
                    style={{ flex: '1 1 240px' }}
                    placeholder="owner-controlled@example.com"
                    value={testRecipient}
                    onChange={(event) => setTestRecipient(event.target.value)}
                  />
                  <button type="button" className="btn btn-secondary" onClick={prepareControlledTest} disabled={!isAdmin || preparingTest || !selectedProvider?.connected || !testRecipient.trim()}>
                    {preparingTest ? 'Preparing...' : 'Prepare test draft'}
                  </button>
                </div>
              </div>
            </div>

            <div className="card integration-setup-card">
              <div className="card-body">
                <h2>Connection behavior</h2>
                <ul>
                  <li>Supabase workspace login remains separate from Gmail or Microsoft mailbox authorization.</li>
                  <li>OAuth uses authorization-code flow with PKCE, signed state validation and encrypted server-side token storage.</li>
                  <li>Tokens are never exposed to browser code, GitHub or chat transcripts.</li>
                  <li>FluxOne never silently changes the sender when multiple mailboxes are connected or the preferred mailbox expires.</li>
                  <li>Messages are marked provider-accepted only after Gmail or Microsoft accepts the send request.</li>
                  <li>Uncertain delivery outcomes are not automatically retried.</li>
                  <li>Autonomous AI replies remain disabled; replies require human review.</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}
