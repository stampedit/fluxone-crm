'use client';

import { useEffect, useState } from 'react';
import AuthGuard from '@/components/AuthGuard';
import Navigation from '@/components/Navigation';
import { authFetch } from '@/lib/apiClient';
import { getCurrentUser } from '@/services/authService';

const scopeLabels = {
  offline_access: 'Keep the mailbox connected with token renewal',
  'https://graph.microsoft.com/User.Read': 'Read the connected mailbox identity',
  'https://graph.microsoft.com/Mail.Send': 'Send approved outreach as the connected mailbox',
  'https://graph.microsoft.com/Mail.Read': 'Read only enough mailbox data to synchronize outreach replies',
};

function statusBadge(status) {
  if (status.connected) return <span className="badge badge-success">Connected</span>;
  if (status.status === 'expired' || status.status === 'error') return <span className="badge badge-danger">Needs attention</span>;
  return <span className="badge badge-gray">Disconnected</span>;
}

export default function IntegrationsPage() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState(null);
  const [testRecipient, setTestRecipient] = useState('');
  const [preparingTest, setPreparingTest] = useState(false);
  const user = getCurrentUser();
  const isAdmin = user?.role === 'admin';

  const loadStatus = async () => {
    try {
      const response = await authFetch('/api/integrations/microsoft/status');
      const data = await response.json();
      setStatus(response.ok ? data : { ...data, status: 'error' });
    } catch (error) {
      setStatus({ configured: false, connected: false, status: 'error', error: error.message, missing: [] });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    window.setTimeout(() => {
      if (params.get('microsoft') === 'connected') {
        setNotice({ type: 'success', text: 'Microsoft 365 mailbox connected successfully.' });
      } else if (params.get('microsoft') === 'error') {
        setNotice({ type: 'error', text: `Microsoft connection failed (${params.get('reason') || 'unknown reason'}).` });
      }
    }, 0);
    const frame = window.requestAnimationFrame(() => loadStatus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const connect = async () => {
    setWorking(true);
    setNotice(null);
    try {
      const response = await authFetch('/api/integrations/microsoft/connect', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Microsoft sign-in could not be started.');
      window.location.href = data.authorizationUrl;
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
      setWorking(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm('Disconnect the Microsoft mailbox? Sending will be disabled until it is reconnected.')) return;
    setWorking(true);
    try {
      const response = await authFetch('/api/integrations/microsoft/disconnect', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not disconnect Microsoft 365.');
      setNotice({ type: 'success', text: 'Microsoft 365 disconnected. Sending is now disabled.' });
      await loadStatus();
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
    } finally {
      setWorking(false);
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
      setNotice({ type: 'success', text: `${data.alreadyExists ? 'Existing controlled test draft found.' : 'Controlled test draft prepared.'} Review and approve it in Autopilot before sending.` });
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
    } finally {
      setPreparingTest(false);
    }
  };

  return (
    <AuthGuard>
      <div className="crm-layout">
        <Navigation />
        <div className="crm-main">
          <div className="crm-content integrations-page">
            <div className="page-header">
              <h1 className="page-title">Integrations</h1>
              <p className="page-subtitle">Connect the real business mailbox used for approved outreach.</p>
            </div>

            {notice && <div className={`message-notice message-notice-${notice.type}`}>{notice.text}</div>}

            <div className="card integration-card">
              <div className="integration-card-header">
                <div className="integration-brand">
                  <span className="integration-logo">M</span>
                  <div>
                    <h2>Microsoft 365</h2>
                    <p>Send approved outreach from the Minor Cleaning Service mailbox through Microsoft Graph.</p>
                  </div>
                </div>
                {status && statusBadge(status)}
              </div>

              <div className="integration-card-body">
                {loading ? (
                  <p className="integration-muted">Loading mailbox status...</p>
                ) : (
                  <>
                    <div className="integration-detail-grid">
                      <div>
                        <span>Mailbox</span>
                        <strong>{status?.email || 'Not connected'}</strong>
                      </div>
                      <div>
                        <span>Status</span>
                        <strong>{status?.status || 'disconnected'}</strong>
                      </div>
                      <div>
                        <span>Token renewal</span>
                        <strong>{status?.expiresAt ? new Date(status.expiresAt).toLocaleString() : 'Not available'}</strong>
                      </div>
                      <div>
                        <span>Provider configuration</span>
                        <strong>{status?.configured ? 'Configured' : 'Not configured'}</strong>
                      </div>
                    </div>

                    {!status?.configured && (
                      <div className="integration-warning">
                        <strong>Server setup is incomplete.</strong>
                        <p>The following server environment values are missing: {(status?.missing || []).join(', ') || 'unknown'}.</p>
                        <p>These values belong in server-only environment variables. Never paste client secrets into chat or browser storage.</p>
                      </div>
                    )}

                    <div className="integration-permissions">
                      <h3>Requested Microsoft permissions</h3>
                      {(status?.scopes?.length ? status.scopes : Object.keys(scopeLabels)).map((scope) => (
                        <div key={scope}>
                          <strong>{scope.replace('https://graph.microsoft.com/', '')}</strong>
                          <span>{scopeLabels[scope] || 'Microsoft Graph access approved during connection'}</span>
                        </div>
                      ))}
                    </div>

                    {status?.error && <p className="integration-error">{status.error}</p>}

                    <div className="integration-actions">
                      {status?.connected ? (
                        <>
                          <button type="button" className="btn btn-secondary" onClick={connect} disabled={!isAdmin || working || !status?.configured}>
                            Reconnect mailbox
                          </button>
                          <button type="button" className="btn btn-outline integration-disconnect" onClick={disconnect} disabled={!isAdmin || working}>
                            {working ? 'Working...' : 'Disconnect'}
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn btn-primary" onClick={connect} disabled={!isAdmin || working || !status?.configured}>
                          {working ? 'Opening Microsoft...' : 'Connect Microsoft 365'}
                        </button>
                      )}
                      {!isAdmin && <span className="integration-muted">Only workspace admins can change mailbox connections.</span>}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="card integration-setup-card">
              <div className="card-body">
                <h2>Controlled mailbox verification</h2>
                <p className="integration-muted">Prepare one draft addressed only to an owner-controlled recipient listed in the server allowlist. This does not send email.</p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
                  <input
                    type="email"
                    className="form-input"
                    style={{ flex: '1 1 240px' }}
                    placeholder="you@example.com"
                    value={testRecipient}
                    onChange={(event) => setTestRecipient(event.target.value)}
                  />
                  <button type="button" className="btn btn-secondary" onClick={prepareControlledTest} disabled={!isAdmin || preparingTest || !status?.connected || !testRecipient.trim()}>
                    {preparingTest ? 'Preparing...' : 'Prepare test draft'}
                  </button>
                </div>
              </div>
            </div>

            <div className="card integration-setup-card">
              <div className="card-body">
                <h2>Connection behavior</h2>
                <ul>
                  <li>Supabase login remains separate from Microsoft mailbox authorization.</li>
                  <li>Tokens are stored encrypted in the server database and are never shown in the browser.</li>
                  <li>Sending stays disabled when authorization expires or the mailbox is disconnected.</li>
                  <li>Messages are marked sent only after Microsoft Graph accepts the send request.</li>
                  <li>Inline attachments are limited to small files suitable for serverless requests and Microsoft Graph file attachments.</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}
