'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import AuthGuard from '@/components/AuthGuard';
import Navigation from '@/components/Navigation';
import { authFetch } from '@/lib/apiClient';
import { readAttachmentFiles } from '@/lib/clientAttachments';
import { formatMegabytes, MAX_ATTACHMENT_BYTES, MAX_TOTAL_ATTACHMENT_BYTES } from '@/lib/attachments';
import { getCurrentUser } from '@/services/authService';
import { sendEmail, scheduleEmail } from '@/services/dataService';
import {
  generateLinkedIn,
  generateMessage,
  getMessagePresets,
  makeMorePersonal as makeMorePersonalMessage,
  regenerate as regenerateMessage,
  shorten as shortenMessage,
} from '@/services/messageGenerator';
import { getLeads, getMessageRecords, getOutreachReplySummaries, saveMessageDraft, updateLead } from '@/services/supabaseService';

const MESSAGE_TEMPLATES = getMessagePresets();
const TONES = ['professional', 'conversational', 'direct', 'networking', 'ultraShort'];
const ANGLES = ['specificService', 'whoHandlesThis', 'localIntro', 'contractor', 'networking'];

const formatDateTime = (value) => {
  if (!value) return 'Not sent';
  return new Date(value).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
};

const formatSize = (bytes = 0) => {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

const statusClass = (status) => {
  if (status === 'sent' || status === 'provider_accepted') return 'badge badge-success';
  if (status === 'failed' || status === 'delivery_uncertain') return 'badge badge-danger';
  if (status === 'scheduled') return 'badge badge-blue';
  if (status === 'approved' || status === 'queued' || status === 'sending') return 'badge badge-warning';
  return 'badge badge-gray';
};

const messageTimestamp = (message) => message.sent_at || message.scheduled_for || message.created_at;

function MailIcon() {
  return (
    <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-10 5L2 7" />
    </svg>
  );
}

function PaperclipIcon() {
  return (
    <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" aria-hidden="true">
      <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

function MessagesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [leads, setLeads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [replySummaries, setReplySummaries] = useState([]);
  const [selectedLead, setSelectedLead] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [mailbox, setMailbox] = useState({ connected: false, status: 'loading', legacyEnabled: false });
  const [senderSettings, setSenderSettings] = useState(null);
  const senderSettingsRef = useRef(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState(MESSAGE_TEMPLATES[0]?.id || 'mcs-universal');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [composerStatus, setComposerStatus] = useState('draft');
  const [savedDraftId, setSavedDraftId] = useState(null);

  const [tone, setTone] = useState('professional');
  const [angle, setAngle] = useState('specificService');
  const [messageType, setMessageType] = useState('initial');
  const [generationOptions, setGenerationOptions] = useState(null);
  const [followUpNumber, setFollowUpNumber] = useState(1);

  const [delayValue, setDelayValue] = useState(3);
  const [delayUnit, setDelayUnit] = useState('days');
  const [sending, setSending] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [notice, setNotice] = useState(null);

  const mailboxSendable = mailbox.connected === true || mailbox.legacyEnabled === true;

  const showNotice = (type, text) => {
    setNotice({ type, text });
    window.setTimeout(() => setNotice(null), 7000);
  };

  const generationDefaults = (lead) => {
    const settings = senderSettingsRef.current || senderSettings || {};
    const displayName = settings.display_name || currentUser?.name || 'James Minor';
    const companyName = settings.company_name || currentUser?.account?.name || 'Minor Cleaning Service LLC';
    const signature = settings.email_signature || [
      displayName,
      `${settings.job_title || 'Owner'} | ${companyName}`,
      settings.business_phone || '',
      settings.website || '',
    ].filter(Boolean).join('\n');
    return {
      tone,
      angle,
      messageType,
      senderName: displayName,
      senderFirstName: displayName.split(/\s+/)[0],
      senderTitle: settings.job_title || 'Owner',
      senderBusiness: companyName.replace(/\s+LLC$/i, ''),
      senderBusinessLegal: companyName,
      senderPhone: settings.business_phone || '',
      senderWebsite: settings.website || '',
      signature,
      postalAddress: settings.mailing_address || '',
      optOutText: settings.opt_out_text || '',
      senderCity: lead?.city || lead?.state || '',
      clientBusiness: '',
      variation: 1,
    };
  };

  const applyGeneratedMessage = (result, options) => {
    setSubject(result.subject || '');
    setBody(result.body || '');
    if (result.meta?.tone) setTone(result.meta.tone);
    if (result.meta?.angle) setAngle(result.meta.angle);
    if (result.meta?.messageType) setMessageType(result.meta.messageType);
    setGenerationOptions({ ...options, ...(result.meta || {}) });
  };

  const generateForLead = (lead, templateId = selectedTemplate) => {
    if (!lead) return;
    const template = MESSAGE_TEMPLATES.find((item) => item.id === templateId) || {};
    const options = {
      ...generationDefaults(lead),
      tone: template.tone || tone,
      angle: template.angle || angle,
      messageType: template.messageType || messageType,
    };
    const result = generateMessage(lead, options);
    applyGeneratedMessage(result, options);
    setSelectedTemplate(templateId);
  };

  const handleSelectLead = (lead) => {
    setSelectedLead(lead);
    setComposerStatus('draft');
    setSavedDraftId(null);
    setAttachments([]);
    setFollowUpNumber(1);
    generateForLead(lead);
  };

  const initializeData = async () => {
    try {
      const user = getCurrentUser();
      setCurrentUser(user);

      const [leadRows, messageRows, replyRows] = await Promise.all([
        getLeads(),
        getMessageRecords().catch((error) => {
          console.error('Could not load durable messages:', error);
          return [];
        }),
        getOutreachReplySummaries().catch((error) => {
          console.error('Could not load outreach replies:', error);
          return [];
        }),
      ]);
      const normalizedLeads = Array.isArray(leadRows) ? leadRows : [];
      setLeads(normalizedLeads);
      setMessages(Array.isArray(messageRows) ? messageRows : []);
      setReplySummaries(Array.isArray(replyRows) ? replyRows : []);

      try {
        const settingsResponse = await authFetch('/api/settings/workspace');
        const settingsPayload = await settingsResponse.json();
        if (settingsResponse.ok) {
          senderSettingsRef.current = settingsPayload.settings || null;
          setSenderSettings(settingsPayload.settings || null);
        }
      } catch (error) {
        console.error('Could not load sender identity settings:', error);
      }

      try {
        const response = await authFetch('/api/integrations/mailbox/status');
        const status = await response.json();
        setMailbox(response.ok ? status : { connected: false, status: 'error', legacyEnabled: false });
      } catch (error) {
        console.error('Could not load mailbox status:', error);
        setMailbox({ connected: false, status: 'error', legacyEnabled: false });
      }

      const requestedLeadId = searchParams?.get('lead');
      if (requestedLeadId) {
        const lead = normalizedLeads.find((item) => String(item.id) === String(requestedLeadId));
        if (lead) handleSelectLead(lead);
      }
    } catch (error) {
      console.error('Error initializing messages:', error);
      showNotice('error', error.message || 'Could not load messages.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => initializeData());
    return () => window.cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredLeads = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return leads;
    return leads.filter((lead) => [
      lead.business_name,
      lead.businessName,
      lead.contact_name,
      lead.contactName,
      lead.email,
      lead.phone,
    ].some((value) => String(value || '').toLowerCase().includes(term)));
  }, [leads, searchTerm]);

  const messagesByLead = useMemo(() => {
    const grouped = {};
    for (const message of messages) {
      if (!message.lead_id) continue;
      if (!grouped[message.lead_id]) grouped[message.lead_id] = [];
      grouped[message.lead_id].push(message);
    }
    return grouped;
  }, [messages]);

  const selectedLeadMessages = selectedLead ? (messagesByLead[selectedLead.id] || []) : [];
  const leadHistory = selectedLeadMessages.filter((message) => !['scheduled', 'draft'].includes(message.status));
  const scheduledMessages = messages.filter((message) => message.status === 'scheduled');
  const selectedScheduledMessages = selectedLeadMessages.filter((message) => message.status === 'scheduled');
  const sentCount = messages.filter((message) => ['sent', 'provider_accepted'].includes(message.status)).length;
  const failedCount = messages.filter((message) => message.status === 'failed').length;

  const templatePerformance = useMemo(() => {
    const performance = {};
    const messageById = new Map(messages.map((message) => [message.id, message]));
    for (const message of messages) {
      if (message.direction === 'inbound') continue;
      const key = message.template_id || 'custom';
      if (!performance[key]) {
        performance[key] = {
          id: key,
          name: MESSAGE_TEMPLATES.find((template) => template.id === key)?.name || (key === 'custom' ? 'Custom message' : key),
          total: 0,
          sent: 0,
          failed: 0,
          replies: 0,
          positive: 0,
        };
      }
      performance[key].total += 1;
      if (['sent', 'provider_accepted'].includes(message.status)) performance[key].sent += 1;
      if (['failed', 'delivery_uncertain'].includes(message.status)) performance[key].failed += 1;
    }

    const countedMessages = new Set();
    for (const reply of replySummaries) {
      const original = reply.original_message_id ? messageById.get(reply.original_message_id) : null;
      if (!original || countedMessages.has(original.id)) continue;
      const key = original.template_id || 'custom';
      if (!performance[key]) continue;
      countedMessages.add(original.id);
      performance[key].replies += 1;
      if (['interested', 'requested_information', 'requested_walkthrough'].includes(reply.classification)) {
        performance[key].positive += 1;
      }
    }

    return Object.values(performance)
      .map((row) => ({
        ...row,
        responseRate: row.sent ? Math.round((row.replies / row.sent) * 100) : 0,
        positiveRate: row.sent ? Math.round((row.positive / row.sent) * 100) : 0,
      }))
      .sort((a, b) => b.sent - a.sent || b.replies - a.replies || a.name.localeCompare(b.name));
  }, [messages, replySummaries]);

  const updateMessageInState = (record) => {
    if (!record?.id) return;
    setMessages((previous) => {
      const index = previous.findIndex((message) => message.id === record.id);
      if (index === -1) return [record, ...previous];
      const copy = [...previous];
      copy[index] = record;
      return copy;
    });
  };

  const runAssistant = (kind) => {
    if (!selectedLead || !generationOptions) return;
    let result;
    let options = { ...generationOptions, variation: (generationOptions.variation || 1) + 1 };

    if (kind === 'regenerate') {
      result = regenerateMessage(selectedLead, options);
    } else if (kind === 'shorten') {
      result = shortenMessage(selectedLead, options);
    } else if (kind === 'natural') {
      result = makeMorePersonalMessage(selectedLead, options);
    } else if (kind === 'tone') {
      const nextTone = TONES[(TONES.indexOf(options.tone) + 1) % TONES.length] || 'professional';
      options = { ...options, tone: nextTone };
      result = generateMessage(selectedLead, options);
    } else if (kind === 'angle') {
      const nextAngle = ANGLES[(ANGLES.indexOf(options.angle) + 1) % ANGLES.length] || 'specificService';
      options = { ...options, angle: nextAngle };
      result = generateMessage(selectedLead, options);
    } else if (kind === 'followup') {
      const nextFollowUp = Math.min(followUpNumber, 3);
      const type = nextFollowUp === 1 ? 'followup1' : nextFollowUp === 2 ? 'followup2' : 'followup3';
      options = { ...options, messageType: type };
      result = generateMessage(selectedLead, options);
      setFollowUpNumber((current) => Math.min(current + 1, 3));
    }

    if (result) applyGeneratedMessage(result, options);
  };

  const copyLinkedInDraft = async () => {
    if (!selectedLead) return;
    const result = generateLinkedIn(selectedLead, generationOptions || generationDefaults(selectedLead));
    try {
      await navigator.clipboard.writeText(result.body);
      showNotice('success', 'LinkedIn draft copied. FluxOne does not send LinkedIn messages automatically.');
    } catch {
      showNotice('error', 'Could not copy the LinkedIn draft.');
    }
  };

  const handleFileChange = async (event) => {
    const files = Array.from(event.target.files || []);
    const { attachments: accepted, errors } = await readAttachmentFiles(files, attachments);
    if (errors.length) showNotice('error', errors.join(' '));
    if (accepted.length) setAttachments((previous) => [...previous, ...accepted]);
    event.target.value = '';
  };

  const removeAttachment = (index) => {
    setAttachments((previous) => previous.filter((_, itemIndex) => itemIndex !== index));
  };

  const composerPayload = () => ({
    leadId: selectedLead.id,
    to: selectedLead.email,
    recipientName: selectedLead.contact_name || selectedLead.contactName,
    businessName: selectedLead.business_name || selectedLead.businessName,
    subject,
    body,
    template: selectedTemplate,
    senderName: currentUser?.name || 'James',
    senderEmail: mailbox.email || currentUser?.email || '',
    attachments,
  });

  const handleSaveDraft = async () => {
    if (!selectedLead || !subject.trim() || !body.trim()) {
      showNotice('error', 'Select a lead and complete the subject and message before saving a draft.');
      return;
    }
    setSavingDraft(true);
    try {
      const record = await saveMessageDraft(composerPayload());
      setSavedDraftId(record.id);
      setComposerStatus('draft');
      updateMessageInState(record);
      showNotice('success', 'Draft saved to the durable message record.');
    } catch (error) {
      showNotice('error', error.message || 'Could not save the draft.');
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSendEmail = async () => {
    if (!selectedLead) return;
    if (!selectedLead.email) {
      showNotice('error', 'This lead does not have an email address. Copy the message and send it manually.');
      return;
    }
    if (!mailboxSendable) {
      showNotice('error', 'Connect and choose a Gmail or Microsoft mailbox before sending. Open Integrations to repair the business mailbox.');
      return;
    }
    if (!subject.trim() || !body.trim()) {
      showNotice('error', 'Complete the subject and message before sending.');
      return;
    }

    setSending(true);
    setComposerStatus('approved');
    try {
      const result = await sendEmail(composerPayload());
      if (result.persistedMessage) updateMessageInState(result.persistedMessage);
      setComposerStatus('provider_accepted');
      setSavedDraftId(null);
      setAttachments([]);
      try {
        await updateLead(selectedLead.id, { status: 'contacted' });
        setLeads((previous) => previous.map((lead) => (lead.id === selectedLead.id ? { ...lead, status: 'contacted' } : lead)));
      } catch (statusError) {
        console.error('Could not update lead status:', statusError);
      }
      showNotice('success', `The email provider accepted the message for ${selectedLead.email}.`);
    } catch (error) {
      setComposerStatus(error.deliveryUncertain ? 'delivery_uncertain' : 'draft');
      showNotice('error', error.message || 'The email provider did not accept the message.');
    } finally {
      setSending(false);
    }
  };

  const handleScheduleMessage = async () => {
    if (!selectedLead || !subject.trim() || !body.trim()) {
      showNotice('error', 'Select a lead and complete the message before scheduling a follow-up.');
      return;
    }
    if (!selectedLead.email) {
      showNotice('error', 'This lead does not have an email address.');
      return;
    }

    const multiplier = delayUnit === 'days' ? 1 : delayUnit === 'weeks' ? 7 : 30;
    const scheduledFor = new Date();
    scheduledFor.setDate(scheduledFor.getDate() + Number(delayValue || 1) * multiplier);

    setScheduling(true);
    try {
      const result = await scheduleEmail({
        ...composerPayload(),
        scheduledFor: scheduledFor.toISOString(),
      });
      if (result.persistedMessage) updateMessageInState(result.persistedMessage);
      showNotice('success', `Follow-up saved for ${formatDateTime(scheduledFor.toISOString())}. It will not send until the controlled queue is enabled.`);
    } catch (error) {
      showNotice('error', error.message || 'Could not schedule the follow-up.');
    } finally {
      setScheduling(false);
    }
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
      showNotice('success', 'Message copied. Manual copies are not marked as sent.');
    } catch {
      showNotice('error', 'Could not copy the message.');
    }
  };

  if (loading) {
    return (
      <AuthGuard>
        <div className="crm-layout">
          <Navigation />
          <div className="crm-main">
            <div className="crm-content">
              <p style={{ color: 'var(--text-secondary)' }}>Loading messages...</p>
            </div>
          </div>
        </div>
      </AuthGuard>
    );
  }

  return (
    <AuthGuard>
      <div className="crm-layout">
        <Navigation />
        <div className="crm-main">
          <div className="crm-content messages-page">
            <div className="page-header messages-header">
              <div>
                <h1 className="page-title">Messages</h1>
                <p className="page-subtitle">Human-approved outreach with durable delivery records.</p>
              </div>
              <div className="messages-stats">
                <div className="card message-stat"><span>Sent</span><strong>{sentCount}</strong></div>
                <div className="card message-stat"><span>Scheduled</span><strong>{scheduledMessages.length}</strong></div>
                <div className="card message-stat"><span>Failed</span><strong>{failedCount}</strong></div>
              </div>
            </div>

            {notice && (
              <div className={`message-notice message-notice-${notice.type}`} role="status">
                {notice.text}
              </div>
            )}

            <div className="messages-grid">
              <aside className="card lead-picker">
                <div className="card-body">
                  <input
                    type="search"
                    className="input"
                    placeholder="Search leads..."
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                  />
                  <div className="lead-list">
                    {filteredLeads.length === 0 && <p className="empty-copy">No leads found.</p>}
                    {filteredLeads.map((lead) => {
                      const count = messagesByLead[lead.id]?.length || 0;
                      const active = selectedLead?.id === lead.id;
                      return (
                        <button
                          type="button"
                          key={lead.id}
                          className={`lead-option ${active ? 'active' : ''}`}
                          onClick={() => handleSelectLead(lead)}
                        >
                          <span className="lead-option-name">{lead.business_name || lead.businessName || 'Unnamed lead'}</span>
                          <span className="lead-option-email">{lead.email || 'No email on file'}</span>
                          <span className="lead-option-meta">
                            <span className="badge badge-gray">{lead.status || 'new'}</span>
                            {count > 0 && <span>{count} message{count === 1 ? '' : 's'}</span>}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </aside>

              <main>
                {selectedLead ? (
                  <>
                    <section className="card composer-card">
                      <div className="composer-header">
                        <div className="composer-title">
                          <span className="composer-icon"><MailIcon /></span>
                          <div>
                            <h2>New outreach message</h2>
                            <p>{selectedLead.business_name || selectedLead.businessName}</p>
                          </div>
                        </div>
                        <span className={statusClass(composerStatus)}>
                          {composerStatus === 'provider_accepted' || composerStatus === 'sent' ? 'Provider accepted' : composerStatus === 'delivery_uncertain' ? 'Delivery uncertain' : composerStatus === 'approved' ? 'Approved' : savedDraftId ? 'Saved draft' : 'Draft'}
                        </span>
                      </div>

                      <div className="composer-body">
                        <div className="mailbox-row">
                          <div>
                            <label>From</label>
                            <strong>{mailbox.email || currentUser?.email || 'No mailbox connected'}</strong>
                          </div>
                          <div className="mailbox-status">
                            <span className={mailbox.connected ? 'badge badge-success' : mailbox.legacyEnabled ? 'badge badge-warning' : 'badge badge-danger'}>
                              {mailbox.connected ? `${mailbox.provider === 'gmail' ? 'Gmail' : 'Microsoft 365'} connected` : mailbox.legacyEnabled ? 'Legacy fallback enabled' : 'Mailbox disconnected'}
                            </span>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => router.push('/integrations')}>
                              Integrations
                            </button>
                          </div>
                        </div>

                        <div className="field-row">
                          <label htmlFor="message-to">To</label>
                          <input id="message-to" className="input" value={selectedLead.email || ''} readOnly placeholder="No email on file" />
                        </div>

                        <div className="field-row">
                          <label htmlFor="message-subject">Subject</label>
                          <input
                            id="message-subject"
                            className="input"
                            value={subject}
                            onChange={(event) => setSubject(event.target.value)}
                            maxLength={300}
                            placeholder="Email subject"
                          />
                        </div>

                        <div className="template-strip" aria-label="Message templates">
                          {MESSAGE_TEMPLATES.map((template) => (
                            <button
                              type="button"
                              key={template.id}
                              className={selectedTemplate === template.id ? 'template-chip active' : 'template-chip'}
                              onClick={() => generateForLead(selectedLead, template.id)}
                            >
                              {template.name}
                            </button>
                          ))}
                        </div>

                        {templatePerformance.length > 0 && (
                          <div className="template-performance" aria-label="Template performance">
                            <div className="template-performance-heading">
                              <strong>Template performance</strong>
                              <span>Measured from durable sends and matched replies. Positive means interested, requested information, or requested walkthrough.</span>
                            </div>
                            <div className="template-performance-list">
                              {templatePerformance.slice(0, 5).map((row) => (
                                <div className="template-performance-row" key={row.id}>
                                  <div>
                                    <strong>{row.name}</strong>
                                    <span>{row.sent} sent · {row.replies} replies</span>
                                  </div>
                                  <div className="template-performance-rates">
                                    <span>{row.responseRate}% response</span>
                                    <span>{row.positiveRate}% positive</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="field-row">
                          <label htmlFor="message-body">Message</label>
                          <textarea
                            id="message-body"
                            className="textarea composer-textarea"
                            rows={13}
                            value={body}
                            onChange={(event) => setBody(event.target.value)}
                            placeholder="Write the outreach message..."
                          />
                        </div>

                        <div className="assistant-panel">
                          <span className="assistant-label">Writing assistant</span>
                          <div className="assistant-actions">
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => runAssistant('regenerate')}>Regenerate</button>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => runAssistant('shorten')}>Shorten</button>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => runAssistant('natural')}>More natural</button>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => runAssistant('tone')}>Change tone</button>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => runAssistant('angle')}>Change angle</button>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => runAssistant('followup')}>Follow-up</button>
                            <button type="button" className="btn btn-ghost btn-sm" onClick={copyLinkedInDraft}>Copy LinkedIn draft</button>
                          </div>
                        </div>

                        <div className="attachments-panel">
                          <div className="attachments-heading">
                            <span className="attachment-icon"><PaperclipIcon /></span>
                            <div>
                              <strong>Attachments</strong>
                              <span>PDF, Office, CSV, TXT, PNG, or JPEG. Up to {formatMegabytes(MAX_ATTACHMENT_BYTES)} MB each, {formatMegabytes(MAX_TOTAL_ATTACHMENT_BYTES)} MB total.</span>
                            </div>
                          </div>
                          <label className="btn btn-secondary btn-sm attachment-input-label">
                            Add attachments
                            <input type="file" multiple onChange={handleFileChange} className="visually-hidden" />
                          </label>
                          {attachments.length > 0 && (
                            <div className="attachment-list">
                              {attachments.map((file, index) => (
                                <div className="attachment-row" key={`${file.filename}-${index}`}>
                                  <div>
                                    <strong>{file.filename}</strong>
                                    <span>{file.contentType || 'Unknown type'} · {formatSize(file.size)}</span>
                                  </div>
                                  <button type="button" className="btn btn-outline btn-sm" onClick={() => removeAttachment(index)}>Remove</button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="composer-footer">
                          <button type="button" className="btn btn-secondary" onClick={handleSaveDraft} disabled={savingDraft || sending}>
                            {savingDraft ? 'Saving draft...' : 'Save draft'}
                          </button>
                          <button type="button" className="btn btn-outline" onClick={handleCopyMessage}>
                            Copy manually
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary composer-send"
                            onClick={handleSendEmail}
                            disabled={sending || !selectedLead.email || !mailboxSendable}
                            title={!mailboxSendable ? 'Connect Gmail or Microsoft 365 before sending.' : ''}
                          >
                            {sending ? 'Sending...' : 'Approve & send'}
                          </button>
                        </div>
                        {!mailboxSendable && (
                          <p className="composer-warning">Sending is disabled because no supported business mailbox is connected. Copying manually does not create a sent status.</p>
                        )}

                        <div className="schedule-panel">
                          <div>
                            <strong>Schedule follow-up</strong>
                            <span>Saved as a durable scheduled record. Controlled automatic sending is not enabled yet.</span>
                          </div>
                          <div className="schedule-controls">
                            <span>Send in</span>
                            <input className="input" type="number" min="1" value={delayValue} onChange={(event) => setDelayValue(event.target.value)} />
                            <select className="select" value={delayUnit} onChange={(event) => setDelayUnit(event.target.value)}>
                              <option value="days">days</option>
                              <option value="weeks">weeks</option>
                              <option value="months">months</option>
                            </select>
                            <button type="button" className="btn btn-secondary btn-sm" onClick={handleScheduleMessage} disabled={scheduling || !selectedLead.email}>
                              {scheduling ? 'Saving...' : 'Schedule'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </section>

                    {selectedScheduledMessages.length > 0 && (
                      <section className="card history-card">
                        <div className="card-body">
                          <h3>Scheduled follow-ups</h3>
                          {selectedScheduledMessages.map((message) => (
                            <article className="history-item" key={message.id}>
                              <div>
                                <strong>{message.subject}</strong>
                                <span>{formatDateTime(message.scheduled_for)}</span>
                              </div>
                              <p>{message.body}</p>
                              <span className={statusClass(message.status)}>{message.status}</span>
                            </article>
                          ))}
                        </div>
                      </section>
                    )}

                    {leadHistory.length > 0 && (
                      <section className="card history-card">
                        <div className="card-body">
                          <h3>Message history</h3>
                          {leadHistory.map((message) => (
                            <article className="history-item" key={message.id}>
                              <div>
                                <strong>{message.subject}</strong>
                                <span>{formatDateTime(messageTimestamp(message))}</span>
                              </div>
                              <p>{message.body}</p>
                              <div className="history-meta">
                                <span className={statusClass(message.status)}>{message.status}</span>
                                <span>{message.provider || 'pending provider'}</span>
                                {message.attachments_metadata?.length > 0 && <span>{message.attachments_metadata.length} attachment{message.attachments_metadata.length === 1 ? '' : 's'}</span>}
                              </div>
                              {message.error && <p className="history-error">{message.error}</p>}
                            </article>
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                ) : (
                  <section className="card empty-composer">
                    <div className="card-body">
                      <span className="composer-icon"><MailIcon /></span>
                      <h2>Select a lead to start a message</h2>
                      <p>Choose a lead from the list to generate a factual, editable outreach draft. Messages are not marked sent until the provider accepts them.</p>
                    </div>
                  </section>
                )}
              </main>
            </div>
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}

export default function MessagesPage() {
  return (
    <Suspense fallback={<div>Loading messages...</div>}>
      <MessagesContent />
    </Suspense>
  );
}
