'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import AuthGuard from '@/components/AuthGuard';
import Navigation from '@/components/Navigation';
import { authFetch } from '@/lib/apiClient';
import { getCurrentUser } from '@/services/authService';
import { sendEmail } from '@/services/dataService';
import { getLeads, getMessageRecords, getOutreachReplySummaries } from '@/services/supabaseService';

const CLASSIFICATIONS = [
  ['needs_human_review', 'Needs review'],
  ['interested', 'Interested'],
  ['requested_information', 'Requested information'],
  ['requested_walkthrough', 'Requested walkthrough'],
  ['not_interested', 'Not interested'],
  ['wrong_contact', 'Wrong contact'],
  ['out_of_office', 'Out of office'],
  ['opt_out', 'Opt out'],
  ['delivery_failure', 'Delivery failure'],
];

const formatDateTime = (value) => value ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '—';
const labelFor = (value) => CLASSIFICATIONS.find(([id]) => id === value)?.[1] || String(value || 'needs review').replaceAll('_', ' ');
const classificationClass = (value) => {
  if (['interested', 'requested_information', 'requested_walkthrough'].includes(value)) return 'badge badge-success';
  if (['opt_out', 'delivery_failure', 'not_interested'].includes(value)) return 'badge badge-danger';
  if (value === 'out_of_office') return 'badge badge-warning';
  return 'badge badge-gray';
};

function InboxContent() {
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [leads, setLeads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [replies, setReplies] = useState([]);
  const [mailbox, setMailbox] = useState({ connected: false, status: 'loading' });
  const [senderSettings, setSenderSettings] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [selectedKey, setSelectedKey] = useState(null);
  const [filter, setFilter] = useState('open');
  const [searchTerm, setSearchTerm] = useState('');
  const [responseBody, setResponseBody] = useState('');
  const [notice, setNotice] = useState(null);

  const showNotice = useCallback((type, text) => {
    setNotice({ type, text });
    window.setTimeout(() => setNotice(null), 7000);
  }, []);

  const loadInbox = useCallback(async () => {
    try {
      const [leadRows, messageRows, replyRows] = await Promise.all([
        getLeads(),
        getMessageRecords().catch(() => []),
        getOutreachReplySummaries().catch(() => []),
      ]);
      setLeads(Array.isArray(leadRows) ? leadRows : []);
      setMessages(Array.isArray(messageRows) ? messageRows : []);
      setReplies(Array.isArray(replyRows) ? replyRows : []);
      setCurrentUser(getCurrentUser());

      const [mailboxResponse, settingsResponse] = await Promise.all([
        authFetch('/api/integrations/mailbox/status').catch(() => null),
        authFetch('/api/settings/workspace').catch(() => null),
      ]);
      if (mailboxResponse) {
        const payload = await mailboxResponse.json().catch(() => ({}));
        setMailbox(mailboxResponse.ok ? payload : { connected: false, status: 'error' });
      }
      if (settingsResponse) {
        const payload = await settingsResponse.json().catch(() => ({}));
        if (settingsResponse.ok) setSenderSettings(payload.settings || null);
      }
    } catch (error) {
      showNotice('error', error.message || 'Could not load the sales inbox.');
    } finally {
      setLoading(false);
    }
  }, [showNotice]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(loadInbox);
    return () => window.cancelAnimationFrame(frame);
  }, [loadInbox]);

  const leadById = useMemo(() => new Map(leads.map((lead) => [lead.id, lead])), [leads]);
  const conversations = useMemo(() => {
    const grouped = new Map();
    for (const reply of replies) {
      const key = reply.conversation_id || reply.original_message_id || reply.id;
      if (!grouped.has(key)) grouped.set(key, { key, replies: [], lead: leadById.get(reply.lead_id) || null });
      grouped.get(key).replies.push(reply);
    }
    return [...grouped.values()].map((conversation) => {
      const sortedReplies = [...conversation.replies].sort((a, b) => new Date(a.received_at) - new Date(b.received_at));
      const first = sortedReplies[0] || {};
      const latest = sortedReplies[sortedReplies.length - 1] || {};
      const outbound = messages.filter((message) => (
        (message.conversation_id && message.conversation_id === first.conversation_id)
        || message.id === first.original_message_id
        || message.parent_message_id === first.original_message_id
      ));
      const timeline = [
        ...outbound.map((message) => ({
          id: `out-${message.id}`,
          direction: 'outbound',
          timestamp: message.provider_accepted_at || message.sent_at || message.created_at,
          subject: message.subject,
          body: message.body,
          status: message.status,
          sender: message.sender_email,
        })),
        ...sortedReplies.map((reply) => ({
          id: `in-${reply.id}`,
          direction: 'inbound',
          timestamp: reply.received_at,
          subject: reply.subject,
          body: reply.body_text || reply.body_preview,
          classification: reply.classification,
          sender: reply.sender_email,
        })),
      ].sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));
      return {
        ...conversation,
        first,
        latest,
        lead: conversation.lead || leadById.get(first.lead_id) || null,
        timeline,
        openCount: sortedReplies.filter((reply) => reply.disposition === 'open').length,
        attentionCount: sortedReplies.filter((reply) => reply.disposition === 'open' && reply.requires_attention).length,
      };
    }).sort((a, b) => new Date(b.latest.received_at || 0) - new Date(a.latest.received_at || 0));
  }, [replies, messages, leadById]);

  const filteredConversations = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return conversations.filter((conversation) => {
      if (filter === 'open' && !conversation.openCount) return false;
      if (filter === 'interested' && !['interested', 'requested_information', 'requested_walkthrough'].includes(conversation.latest.classification)) return false;
      if (filter === 'archived' && conversation.latest.disposition !== 'ignored') return false;
      if (!term) return true;
      return [
        conversation.lead?.business_name,
        conversation.latest.sender_email,
        conversation.latest.subject,
        conversation.latest.body_text || conversation.latest.body_preview,
      ].some((value) => String(value || '').toLowerCase().includes(term));
    });
  }, [conversations, filter, searchTerm]);

  const selectedConversation = conversations.find((conversation) => conversation.key === selectedKey) || filteredConversations[0] || null;
  const selectedReply = selectedConversation?.latest || null;

  const openConversation = (conversation) => {
    setSelectedKey(conversation.key);
    setResponseBody('');
  };

  const syncReplies = async () => {
    setWorking(true);
    try {
      const response = await authFetch('/api/integrations/replies/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ limit: 50 }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Reply synchronization failed.');
      showNotice('success', `Mailbox synchronized. ${payload.synced || 0} relevant repl${payload.synced === 1 ? 'y' : 'ies'} recorded.`);
      await loadInbox();
    } catch (error) {
      showNotice('error', error.message);
    } finally {
      setWorking(false);
    }
  };

  const updateDisposition = async (reply, disposition, classification = null) => {
    if (!reply) return;
    setWorking(true);
    try {
      const response = await authFetch('/api/outreach/replies/disposition', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ replyId: reply.id, disposition, ...(classification ? { classification } : {}) }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Reply could not be updated.');
      showNotice('success', disposition === 'open' ? 'Conversation reopened.' : disposition === 'ignored' ? 'Conversation archived.' : 'Reply updated.');
      await loadInbox();
    } catch (error) {
      showNotice('error', error.message);
    } finally {
      setWorking(false);
    }
  };

  const updateConversationDisposition = async (conversation, disposition) => {
    if (!conversation) return;
    const replyIds = conversation.replies
      .filter((reply) => disposition === 'open' || reply.disposition !== 'ignored')
      .map((reply) => reply.id);
    setWorking(true);
    try {
      const response = await authFetch('/api/outreach/replies/disposition', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ replyIds, disposition }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Conversation could not be updated.');
      showNotice('success', disposition === 'open' ? 'Conversation reopened.' : disposition === 'ignored' ? 'Conversation archived.' : 'Conversation resolved.');
      await loadInbox();
    } catch (error) {
      showNotice('error', error.message);
    } finally {
      setWorking(false);
    }
  };

  const sendManualResponse = async () => {
    if (!selectedConversation || !selectedReply) return;
    if (!responseBody.trim()) {
      showNotice('error', 'Write a response before sending.');
      return;
    }
    if (!mailbox.connected) {
      showNotice('error', 'Connect Gmail or Microsoft 365 before sending a manual response.');
      return;
    }
    const settings = senderSettings || {};
    const displayName = settings.display_name || currentUser?.name || 'James Minor';
    const companyName = settings.company_name || currentUser?.account?.name || 'Minor Cleaning Service LLC';
    const signature = settings.email_signature || [displayName, `${settings.job_title || 'Owner'} | ${companyName}`, settings.business_phone || '', settings.website || ''].filter(Boolean).join('\n');
    const finalBody = responseBody.includes(signature) ? responseBody.trim() : `${responseBody.trim()}\n\n${signature}`;
    setWorking(true);
    try {
      await sendEmail({
        leadId: selectedReply.lead_id,
        campaignId: selectedReply.campaign_id,
        parentMessageId: selectedReply.original_message_id,
        conversationId: selectedReply.conversation_id,
        replyToInternetMessageId: selectedReply.internet_message_id,
        to: selectedReply.sender_email,
        subject: selectedReply.subject?.replace(/^(re:\s*)+/i, '') ? `Re: ${selectedReply.subject.replace(/^(re:\s*)+/i, '')}` : 'Re: Cleaning services',
        body: finalBody,
        template: 'manual-reply',
        senderName: displayName,
        senderEmail: mailbox.email || currentUser?.email || '',
      });
      setResponseBody('');
      showNotice('success', 'Manual response sent. Marking the conversation resolved.');
      await updateConversationDisposition(selectedConversation, 'resolved');
    } catch (error) {
      showNotice('error', error.message || 'Manual response could not be sent.');
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="crm-layout">
      <Navigation />
      <div className="crm-main">
        <div className="crm-content inbox-page">
          <div className="page-header inbox-header">
            <div>
              <h1 className="page-title">Sales inbox</h1>
              <p className="page-subtitle">Prospect replies, classifications, threaded history, and manual responses in one workspace.</p>
            </div>
            <button className="btn btn-secondary" type="button" onClick={syncReplies} disabled={working || !mailbox.connected}>{working ? 'Working…' : 'Sync replies'}</button>
          </div>

          {notice && <div className={`inbox-notice ${notice.type}`}>{notice.text}</div>}
          {!mailbox.connected && !loading && <div className="inbox-notice error">No supported mailbox is connected. Replies and manual sending require Gmail or Microsoft 365.</div>}

          <div className="inbox-layout">
            <aside className="card inbox-list-card">
              <div className="card-body">
                <div className="inbox-filter-row">
                  <input className="input" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search replies or businesses" />
                  <select className="select" value={filter} onChange={(event) => setFilter(event.target.value)}>
                    <option value="open">Open</option>
                    <option value="interested">Interested</option>
                    <option value="all">All</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div className="inbox-conversation-list">
                  {filteredConversations.map((conversation) => (
                    <button type="button" key={conversation.key} className={selectedConversation?.key === conversation.key ? 'inbox-conversation active' : 'inbox-conversation'} onClick={() => openConversation(conversation)}>
                      <span className="inbox-conversation-top">
                        <strong>{conversation.lead?.business_name || conversation.latest.sender_email}</strong>
                        {conversation.attentionCount > 0 && <span className="inbox-unread-dot" aria-label="Needs attention" />}
                      </span>
                      <span>{conversation.latest.subject || 'No subject'}</span>
                      <small>{conversation.latest.sender_email} · {formatDateTime(conversation.latest.received_at)}</small>
                      <span className={classificationClass(conversation.latest.classification)}>{labelFor(conversation.latest.classification)}</span>
                    </button>
                  ))}
                  {!loading && !filteredConversations.length && <p className="inbox-empty">No prospect replies match this view.</p>}
                  {loading && <p className="inbox-empty">Loading inbox…</p>}
                </div>
              </div>
            </aside>

            <main className="card inbox-detail-card">
              {selectedConversation ? (
                <>
                  <div className="card-header inbox-detail-header">
                    <div>
                      <h2>{selectedConversation.lead?.business_name || selectedReply.sender_email}</h2>
                      <p>{selectedReply.sender_email} · {selectedConversation.timeline.length} timeline item{selectedConversation.timeline.length === 1 ? '' : 's'}</p>
                    </div>
                    <div className="inbox-detail-actions">
                      <select className="select" value={selectedReply.classification} onChange={(event) => updateDisposition(selectedReply, selectedReply.disposition, event.target.value)} disabled={working}>
                        {CLASSIFICATIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                      </select>
                      {selectedReply.disposition !== 'open' && <button type="button" className="btn btn-outline btn-sm" onClick={() => updateConversationDisposition(selectedConversation, 'open')} disabled={working}>Reopen</button>}
                      {selectedReply.disposition === 'open' && <button type="button" className="btn btn-outline btn-sm" onClick={() => updateConversationDisposition(selectedConversation, 'resolved')} disabled={working}>Resolve</button>}
                      {selectedReply.disposition !== 'ignored' && <button type="button" className="btn btn-outline btn-sm" onClick={() => updateConversationDisposition(selectedConversation, 'ignored')} disabled={working}>Archive</button>}
                    </div>
                  </div>
                  <div className="card-body inbox-thread">
                    {selectedConversation.timeline.map((item) => (
                      <article className={item.direction === 'inbound' ? 'thread-item inbound' : 'thread-item outbound'} key={item.id}>
                        <div className="thread-meta">
                          <strong>{item.direction === 'inbound' ? item.sender : `You → ${selectedReply.sender_email}`}</strong>
                          <span>{formatDateTime(item.timestamp)}</span>
                        </div>
                        <h3>{item.subject || 'No subject'}</h3>
                        <p>{item.body || 'No preview stored.'}</p>
                        <div className="thread-badges">
                          <span className="badge badge-gray">{item.direction}</span>
                          {item.status && <span className="badge badge-blue">{String(item.status).replaceAll('_', ' ')}</span>}
                          {item.classification && <span className={classificationClass(item.classification)}>{labelFor(item.classification)}</span>}
                        </div>
                      </article>
                    ))}
                  </div>
                  <div className="inbox-reply-composer">
                    <label htmlFor="manual-response">Manual response</label>
                    <textarea id="manual-response" className="textarea" rows="7" value={responseBody} onChange={(event) => setResponseBody(event.target.value)} placeholder="Write a concise, personal response. Your configured signature is appended automatically." />
                    <div className="inbox-composer-footer">
                      <span>Threaded through the connected mailbox when provider threading identifiers are available.</span>
                      <button type="button" className="btn btn-primary" onClick={sendManualResponse} disabled={working || !mailbox.connected || !responseBody.trim()}>{working ? 'Sending…' : 'Send response'}</button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="card-body inbox-empty-detail">
                  <h2>No conversation selected</h2>
                  <p>Sync the connected mailbox or choose a prospect reply to review the thread and respond manually.</p>
                </div>
              )}
            </main>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function InboxPage() {
  return (
    <AuthGuard>
      <InboxContent />
    </AuthGuard>
  );
}
