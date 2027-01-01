'use client';

import { useCallback, useState, useEffect } from 'react';
import { deleteAllLeads, deleteAllClients, deleteAllMessages, clearAllLocalData } from '@/services/supabaseService';
import Navigation from '@/components/Navigation';
import AuthGuard from '@/components/AuthGuard';
import { authFetch } from '@/lib/apiClient';
import { getCurrentUserSync } from '@/services/authService';
import { scanBrowserData, importBrowserData } from '@/services/browserDataImport';
import TeamReview from '@/components/TeamReview';

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState('profile');
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    displayName: 'James Minor',
    jobTitle: 'Owner',
    businessName: 'Minor Cleaning Service LLC',
    email: 'contact@minorcleaningservices.com',
    replyToEmail: 'contact@minorcleaningservices.com',
    phone: '(605) 940-8363',
    address: '',
    website: 'minorcleaningservices.com',
    emailSignature: '',
    optOutText: 'If you would rather not receive occasional cleaning service emails, reply "no thanks" and I will remove you.',
    description: 'Professional cleaning services for commercial and residential properties'
  });

  const [generalSettings, setGeneralSettings] = useState({
    timezone: 'America/Chicago',
    currency: 'USD',
    dateFormat: 'MM/DD/YYYY',
    notifications: true,
    autoBackup: true,
    darkMode: false
  });

  const [integrationStatus, setIntegrationStatus] = useState(null);
  const [browserData, setBrowserData] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const isAdmin = getCurrentUserSync()?.role === 'admin';

  const loadIntegrationStatus = useCallback(async () => {
    try {
      const res = await authFetch('/api/integrations/status');
      const body = await res.json();
      setIntegrationStatus(res.ok ? body : { error: body.error || 'Could not load integration status.' });
    } catch (error) {
      setIntegrationStatus({ error: error.message });
    }
  }, []);

  const loadWorkspaceSettings = useCallback(async () => {
    try {
      const res = await authFetch('/api/settings/workspace');
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Could not load sender identity.');
      const settings = body.settings || {};
      setFormData((current) => ({
        ...current,
        displayName: settings.display_name || current.displayName,
        jobTitle: settings.job_title || current.jobTitle,
        businessName: settings.company_name || current.businessName,
        email: settings.business_email || current.email,
        replyToEmail: settings.reply_to_email || settings.business_email || current.replyToEmail,
        phone: settings.business_phone || current.phone,
        address: settings.mailing_address || current.address,
        website: settings.website || current.website,
        emailSignature: settings.email_signature || '',
        optOutText: settings.opt_out_text || current.optOutText,
      }));
    } catch (error) {
      console.error('Could not load workspace sender identity:', error);
    }
  }, []);

  const handleImportBrowserData = async () => {
    setImporting(true);
    setImportResult(null);
    try {
      setImportResult(await importBrowserData());
    } catch (error) {
      setImportResult({ failures: [error.message] });
    } finally {
      setBrowserData(scanBrowserData());
      setImporting(false);
    }
  };

  const handleSave = async (section) => {
    setLoading(true);
    try {
      if (section === 'profile') {
        const response = await authFetch('/api/settings/workspace', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            display_name: formData.displayName,
            job_title: formData.jobTitle,
            company_name: formData.businessName,
            business_email: formData.email,
            reply_to_email: formData.replyToEmail,
            business_phone: formData.phone,
            website: formData.website,
            mailing_address: formData.address,
            email_signature: formData.emailSignature,
            opt_out_text: formData.optOutText,
          }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Could not save sender identity.');
        localStorage.setItem('fluxone_business_profile', JSON.stringify(formData));
      } else if (section === 'general') {
        localStorage.setItem('fluxone_general_settings', JSON.stringify(generalSettings));
      }
      alert(`${section.charAt(0).toUpperCase() + section.slice(1)} settings saved successfully!`);
    } catch (error) {
      console.error('Error saving settings:', error);
      alert(error.message || 'Error saving settings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      // Load saved settings from localStorage
      const savedProfile = JSON.parse(localStorage.getItem('fluxone_business_profile') || 'null');
      if (savedProfile) setFormData((current) => ({ ...current, ...savedProfile }));
      const savedGeneral = JSON.parse(localStorage.getItem('fluxone_general_settings') || 'null');
      if (savedGeneral) setGeneralSettings(savedGeneral);
      localStorage.removeItem('fluxone_integrations');
      setBrowserData(scanBrowserData());
      loadWorkspaceSettings();
      if (isAdmin) loadIntegrationStatus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isAdmin, loadIntegrationStatus, loadWorkspaceSettings]);

  const handleDeleteAllLeads = async () => {
    if (!confirm('Are you sure you want to delete ALL leads?')) return;
    try {
      await deleteAllLeads();
      alert('All leads deleted.');
    } catch (error) {
      console.error('Error deleting all leads:', error);
      alert('Error deleting all leads: ' + error.message);
    }
  };

  const handleDeleteAllClients = async () => {
    if (!confirm('Are you sure you want to delete ALL clients?')) return;
    try {
      await deleteAllClients();
      alert('All clients deleted.');
    } catch (error) {
      console.error('Error deleting all clients:', error);
      alert('Error deleting all clients: ' + error.message);
    }
  };

  const handleDeleteAllMessages = async () => {
    if (!confirm('Are you sure you want to delete ALL messages?')) return;
    try {
      await deleteAllMessages();
      alert('All messages deleted.');
    } catch (error) {
      console.error('Error deleting all messages:', error);
      alert('Error deleting all messages: ' + error.message);
    }
  };

  const handleClearAllLocal = () => {
    if (scanBrowserData().total > 0) {
      alert('This browser still has records that are not in the database. Import them from Settings → Data first.');
      return;
    }
    if (!confirm('Clear all locally stored test data and reload the page?')) return;
    clearAllLocalData();
    alert('Local data cleared. The page will now reload.');
    window.location.reload();
  };

  return (
    <AuthGuard>
      <div className="crm-layout">
        <Navigation />
        <div className="crm-main">
          <div className="crm-content">
            {/* Header */}
            <div className="page-header">
              <h1 className="page-title">Settings</h1>
              <p className="page-subtitle">Manage your business settings and preferences</p>
            </div>

            {/* Tab Navigation */}
            <div className="card" style={{ marginBottom: '24px' }}>
              <div style={{ display: 'flex', borderBottom: '1px solid var(--border)' }}>
                {[
                  { id: 'profile', label: 'Business Profile' },
                  { id: 'integrations', label: 'Integrations' },
                  { id: 'team', label: 'Team' },
                  { id: 'data', label: 'Data' },
                  { id: 'general', label: 'General' }
                ].map(tab => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className="nav-link"
                    style={{ 
                      padding: '16px 24px', 
                      borderBottom: activeTab === tab.id ? '2px solid var(--accent)' : 'none',
                      marginBottom: '-1px',
                      borderRadius: '0',
                      background: activeTab === tab.id ? 'transparent' : 'transparent',
                      color: activeTab === tab.id ? 'var(--accent)' : 'var(--text-secondary)'
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Tab Content */}
            <div className="card">
              {activeTab === 'profile' && (
                <div>
                  <div className="card-header">
                    <h2 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--text-primary)' }}>
                      Business Profile
                    </h2>
                  </div>
                  <div className="card-body">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                      <div className="grid grid-cols-2" style={{ gap: '20px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Sender Display Name
                          </label>
                          <input
                            type="text"
                            value={formData.displayName}
                            onChange={(e) => setFormData({...formData, displayName: e.target.value})}
                            className="input"
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Job Title
                          </label>
                          <input
                            type="text"
                            value={formData.jobTitle}
                            onChange={(e) => setFormData({...formData, jobTitle: e.target.value})}
                            className="input"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2" style={{ gap: '20px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Business Name
                          </label>
                          <input
                            type="text"
                            value={formData.businessName}
                            onChange={(e) => setFormData({...formData, businessName: e.target.value})}
                            className="input"
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Email
                          </label>
                          <input
                            type="email"
                            value={formData.email}
                            onChange={(e) => setFormData({...formData, email: e.target.value})}
                            className="input"
                          />
                        </div>
                      </div>
                      
                      <div className="grid grid-cols-2" style={{ gap: '20px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Reply-to Email
                          </label>
                          <input
                            type="email"
                            value={formData.replyToEmail}
                            onChange={(e) => setFormData({...formData, replyToEmail: e.target.value})}
                            className="input"
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Phone
                          </label>
                          <input
                            type="tel"
                            value={formData.phone}
                            onChange={(e) => setFormData({...formData, phone: e.target.value})}
                            className="input"
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Website
                          </label>
                          <input
                            type="url"
                            value={formData.website}
                            onChange={(e) => setFormData({...formData, website: e.target.value})}
                            className="input"
                          />
                        </div>
                      </div>
                      
                      <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                          Business mailing address required for commercial email
                        </label>
                        <input
                          type="text"
                          value={formData.address}
                          onChange={(e) => setFormData({...formData, address: e.target.value})}
                          className="input"
                          placeholder="3600 S Broek Dr, Unit 2, Sioux Falls, SD 57106"
                        />
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                          Email signature (leave blank to use the automatic signature)
                        </label>
                        <textarea
                          value={formData.emailSignature}
                          onChange={(e) => setFormData({...formData, emailSignature: e.target.value})}
                          className="textarea"
                          rows={5}
                          placeholder={`${formData.displayName}\n${formData.jobTitle} | ${formData.businessName}\n${formData.phone}\n${formData.website}`}
                        />
                      </div>

                      <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                          Commercial email opt-out language
                        </label>
                        <textarea
                          value={formData.optOutText}
                          onChange={(e) => setFormData({...formData, optOutText: e.target.value})}
                          className="textarea"
                          rows={3}
                        />
                      </div>
                      
                      <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                          Description
                        </label>
                        <textarea
                          value={formData.description}
                          onChange={(e) => setFormData({...formData, description: e.target.value})}
                          className="textarea"
                          rows={4}
                        />
                      </div>
                      
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          onClick={() => handleSave('profile')}
                          disabled={loading}
                          className="btn btn-primary"
                        >
                          {loading ? (
                            <span style={{ display: 'flex', alignItems: 'center' }}>
                              <div className="loading" style={{ marginRight: '8px' }}></div>
                              Saving...
                            </span>
                          ) : 'Save Profile'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'integrations' && (
                <div>
                  <div className="card-header">
                    <h2 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--text-primary)' }}>
                      API Integrations
                    </h2>
                  </div>
                  <div className="card-body">
                    <div style={{ padding: '16px', borderRadius: '10px', background: 'var(--bg-secondary)', borderLeft: '4px solid var(--info)', marginBottom: '16px' }}>
                      <p style={{ fontSize: '14px', color: 'var(--text-secondary)', margin: 0 }}>
                        API keys are stored only as server environment variables (GOOGLE_PLACES_API_KEY, HUNTER_API_KEY) and are never sent to the browser.
                      </p>
                    </div>
                    {!isAdmin ? (
                      <p style={{ color: 'var(--text-muted)' }}>Only workspace admins can view integration status.</p>
                    ) : integrationStatus?.error ? (
                      <p style={{ color: 'var(--danger, #DC2626)' }}>{integrationStatus.error}</p>
                    ) : !integrationStatus ? (
                      <p style={{ color: 'var(--text-muted)' }}>Checking…</p>
                    ) : (
                      <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
                        <div>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Google Places</div>
                          <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Business search and lead discovery</div>
                        </div>
                        <span className="badge" style={{ background: integrationStatus?.googlePlaces ? '#f0fdf4' : '#f3f4f6', color: integrationStatus?.googlePlaces ? '#15803d' : '#71717A', padding: '4px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {integrationStatus?.googlePlaces ? 'Configured' : 'Not configured'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
                        <div>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Hunter.io</div>
                          <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Public business email lookup</div>
                        </div>
                        <span className="badge" style={{ background: integrationStatus?.hunter ? '#f0fdf4' : '#f3f4f6', color: integrationStatus?.hunter ? '#15803d' : '#71717A', padding: '4px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {integrationStatus?.hunter ? 'Configured' : 'Not configured'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', padding: '12px 0' }}>
                        <div>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Microsoft 365 mailbox</div>
                          <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>OAuth connection for approved outreach sending</div>
                        </div>
                        <a href="/integrations" className="btn btn-secondary btn-sm">Manage mailbox</a>
                      </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'team' && (
                <div>
                  <div className="card-header">
                    <h2 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--text-primary)' }}>
                      Team access
                    </h2>
                  </div>
                  <div className="card-body">
                    {isAdmin ? <TeamReview /> : (
                      <p style={{ color: 'var(--text-muted)' }}>Only workspace admins can manage team access.</p>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'data' && (
                <div>
                  <div className="card-header">
                    <h2 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--text-primary)' }}>
                      Browser-only data
                    </h2>
                  </div>
                  <div className="card-body">
                    <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
                      Older versions of FluxOne sometimes saved records only in this browser when the database was unreachable. FluxOne now saves everything to the database. Import anything found here so it isn&apos;t lost — duplicates are skipped and the browser copy is archived, not deleted.
                    </p>
                    {browserData && browserData.total > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        <ul style={{ margin: 0, paddingLeft: '20px', color: 'var(--text-primary)', fontSize: '14px' }}>
                          {browserData.leads > 0 && <li>{browserData.leads} lead(s)</li>}
                          {browserData.clients > 0 && <li>{browserData.clients} client(s)</li>}
                          {browserData.groups > 0 && <li>{browserData.groups} lead group(s)</li>}
                          {browserData.leadUpdates > 0 && <li>Pipeline changes (status, follow-ups, notes, tags) for {browserData.leadUpdates} lead(s)</li>}
                        </ul>
                        <div>
                          <button onClick={handleImportBrowserData} disabled={importing} className="btn btn-primary">
                            {importing ? 'Importing…' : 'Import to database'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p style={{ fontSize: '14px', color: 'var(--text-muted)' }}>No browser-only records found on this device.</p>
                    )}
                    {importResult && (
                      <div style={{ marginTop: '16px', fontSize: '14px', color: 'var(--text-secondary)' }}>
                        <p style={{ margin: '0 0 4px' }}>
                          Imported {importResult.leadsImported || 0} lead(s), {importResult.clientsImported || 0} client(s), {importResult.groupsImported || 0} group(s); updated {importResult.leadsUpdated || 0} lead(s); skipped {(importResult.leadsSkipped || 0) + (importResult.clientsSkipped || 0)} duplicate(s).
                        </p>
                        {importResult.failures?.length > 0 && (
                          <ul style={{ margin: 0, paddingLeft: '20px', color: 'var(--danger, #DC2626)' }}>
                            {importResult.failures.map((f, i) => <li key={i}>{f}</li>)}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'general' && (
                <div>
                  <div className="card-header">
                    <h2 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--text-primary)' }}>
                      General Settings
                    </h2>
                  </div>
                  <div className="card-body">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                      <div className="grid grid-cols-2" style={{ gap: '20px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Timezone
                          </label>
                          <select
                            value={generalSettings.timezone}
                            onChange={(e) => setGeneralSettings({...generalSettings, timezone: e.target.value})}
                            className="select"
                          >
                            <option value="America/New_York">Eastern Time</option>
                            <option value="America/Chicago">Central Time</option>
                            <option value="America/Denver">Mountain Time</option>
                            <option value="America/Los_Angeles">Pacific Time</option>
                          </select>
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Currency
                          </label>
                          <select
                            value={generalSettings.currency}
                            onChange={(e) => setGeneralSettings({...generalSettings, currency: e.target.value})}
                            className="select"
                          >
                            <option value="USD">USD ($)</option>
                            <option value="EUR">EUR (€)</option>
                            <option value="GBP">GBP (£)</option>
                          </select>
                        </div>
                      </div>
                      
                      <div className="grid grid-cols-2" style={{ gap: '20px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', marginBottom: '6px' }}>
                            Date Format
                          </label>
                          <select
                            value={generalSettings.dateFormat}
                            onChange={(e) => setGeneralSettings({...generalSettings, dateFormat: e.target.value})}
                            className="select"
                          >
                            <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                            <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                            <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                          </select>
                        </div>
                      </div>
                      
                      <div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={generalSettings.notifications}
                              onChange={(e) => setGeneralSettings({...generalSettings, notifications: e.target.checked})}
                              style={{ width: '16px', height: '16px' }}
                            />
                            <span style={{ fontSize: '14px', color: 'var(--text-primary)' }}>Enable email notifications</span>
                          </label>
                          
                          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={generalSettings.autoBackup}
                              onChange={(e) => setGeneralSettings({...generalSettings, autoBackup: e.target.checked})}
                              style={{ width: '16px', height: '16px' }}
                            />
                            <span style={{ fontSize: '14px', color: 'var(--text-primary)' }}>Enable automatic backups</span>
                          </label>
                          
                          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={generalSettings.darkMode}
                              onChange={(e) => setGeneralSettings({...generalSettings, darkMode: e.target.checked})}
                              style={{ width: '16px', height: '16px' }}
                            />
                            <span style={{ fontSize: '14px', color: 'var(--text-primary)' }}>Enable dark mode</span>
                          </label>
                        </div>
                      </div>
                      
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          onClick={() => handleSave('general')}
                          disabled={loading}
                          className="btn btn-primary"
                        >
                          {loading ? (
                            <span style={{ display: 'flex', alignItems: 'center' }}>
                              <div className="loading" style={{ marginRight: '8px' }}></div>
                              Saving...
                            </span>
                          ) : 'Save Settings'}
                        </button>
                      </div>

                      <div style={{ borderTop: '1px solid var(--border)', paddingTop: '24px' }}>
                        <h3 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--text-primary)', margin: '0 0 8px 0' }}>
                          Data Management (Test Cleanup)
                        </h3>
                        <p style={{ fontSize: '14px', color: 'var(--text-secondary)', margin: '0 0 16px 0' }}>
                          Remove practice data before going live. Clearing local data also removes any cached browser entries.
                        </p>
                        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                          <button
                            onClick={handleDeleteAllLeads}
                            className="btn btn-outline"
                            style={{ color: 'var(--error)', borderColor: 'var(--error)' }}
                          >
                            Delete All Leads
                          </button>
                          <button
                            onClick={handleDeleteAllClients}
                            className="btn btn-outline"
                            style={{ color: 'var(--error)', borderColor: 'var(--error)' }}
                          >
                            Delete All Clients
                          </button>
                          <button
                            onClick={handleDeleteAllMessages}
                            className="btn btn-outline"
                            style={{ color: 'var(--error)', borderColor: 'var(--error)' }}
                          >
                            Delete All Messages
                          </button>
                          <button
                            onClick={handleClearAllLocal}
                            className="btn btn-outline"
                            style={{ color: 'var(--error)', borderColor: 'var(--error)' }}
                          >
                            Clear All Local Data
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}
