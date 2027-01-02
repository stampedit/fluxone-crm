'use client';

import { useMemo, useState, useEffect } from 'react';
import AuthGuard from '@/components/AuthGuard';
import Navigation from '@/components/Navigation';
import { authFetch } from '@/lib/apiClient';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'queue', label: 'Queue' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'replies', label: 'Replies' },
  { id: 'activity', label: 'Activity' },
];

const INDUSTRY_OPTIONS = [
  ['property_management', 'Property management'],
  ['apartment_complexes', 'Apartment complexes'],
  ['commercial_offices', 'Commercial offices'],
  ['car_dealerships', 'Car dealerships'],
  ['contractors', 'Contractors'],
  ['industrial_facilities', 'Industrial facilities'],
  ['medical_offices', 'Medical offices'],
  ['dental_offices', 'Dental offices'],
  ['fitness_centers', 'Fitness centers'],
  ['retail_stores', 'Retail stores'],
  ['restaurants', 'Restaurants'],
  ['financial_institutions', 'Financial institutions'],
  ['educational_facilities', 'Educational facilities'],
];

const INITIAL_MESSAGE_OPTIONS = [
  ['initial', 'Industry-adaptive introduction'],
  ['shortDirect', 'Short direct outreach'],
  ['walkthroughInvite', 'Walkthrough or quote invitation'],
  ['backupOffer', 'Backup cleaning company offer'],
];

const statusLabel = (status) => String(status || 'queued').replaceAll('_', ' ');
const statusClass = (status) => {
  if (['draft_ready', 'approved'].includes(status)) return 'badge-green';
  if (['failed'].includes(status)) return 'badge-red';
  if (['paused', 'needs_revision'].includes(status)) return 'badge-yellow';
  if (['skipped'].includes(status)) return 'badge-gray';
  return 'badge-blue';
};
const formatDate = (value) => value ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '—';

export default function AutopilotPage() {
  const [activeTab, setActiveTab] = useState('overview');
  const [state, setState] = useState(null);
  const [selectedLeadIds, setSelectedLeadIds] = useState([]);
  const [targetIndustries, setTargetIndustries] = useState(INDUSTRY_OPTIONS.map(([id]) => id));
  const [serviceArea, setServiceArea] = useState('Sioux Falls, SD');
  const [dailySendLimit, setDailySendLimit] = useState(10);
  const [initialMessageType, setInitialMessageType] = useState('initial');
  const [followUpIntervals, setFollowUpIntervals] = useState([4, 7, 9]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState(null);

  const loadState = async () => {
    try {
      const response = await authFetch('/api/autopilot/state');
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not load Autopilot.');
      setState(body);
      if (body.campaign) {
        setServiceArea(body.campaign.service_area || 'Sioux Falls, SD');
        setDailySendLimit(body.campaign.daily_send_limit || 10);
        if (Array.isArray(body.campaign.target_industries)) setTargetIndustries(body.campaign.target_industries);
        setInitialMessageType(body.campaign.initial_message_type || 'initial');
        if (Array.isArray(body.campaign.follow_up_intervals_business_days)) setFollowUpIntervals(body.campaign.follow_up_intervals_business_days);
      }
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(loadState);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const queueItems = useMemo(() => state?.queue || [], [state]);
  const drafts = useMemo(() => state?.drafts || [], [state]);
  const unqueuedLeads = useMemo(() => state?.unqueuedLeads || [], [state]);
  const campaignPaused = state?.campaign?.status === 'paused' || state?.campaign?.autopilot_enabled === false;
  const campaignCancelled = state?.campaign?.status === 'cancelled';
  const actionable = queueItems.filter((item) => ['queued', 'needs_revision'].includes(item.status)).length;
  const attention = queueItems.filter((item) => ['failed', 'needs_revision'].includes(item.status));
  const attentionReplies = (state?.replies || []).filter((reply) => reply.requires_attention && reply.disposition === 'open');
  const upcomingFollowUps = state?.followUps || [];
  const approvedCount = state?.stats?.approvedForSending || 0;

  const toggleLead = (id) => setSelectedLeadIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const toggleIndustry = (id) => setTargetIndustries((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const updateFollowUpInterval = (index, value) => setFollowUpIntervals((current) => current.map((item, itemIndex) => itemIndex === index ? Math.min(Math.max(Number(value) || 1, 1), 60) : item));

  const runAction = async (path, body, successMessage) => {
    setWorking(true);
    setNotice(null);
    try {
      const response = await authFetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Autopilot action failed.');
      setNotice({ type: 'success', text: successMessage });
      setSelectedLeadIds([]);
      await loadState();
      return result;
    } catch (error) {
      setNotice({ type: 'error', text: error.message });
      return null;
    } finally {
      setWorking(false);
    }
  };

  const campaignSettings = () => ({
    serviceArea,
    targetIndustries,
    dailySendLimit,
    followUpIntervals,
    initialMessageType,
  });
  const assignSelected = () => runAction('/api/autopilot/queue', {
    leadIds: selectedLeadIds,
    campaign: campaignSettings(),
  }, `${selectedLeadIds.length} lead${selectedLeadIds.length === 1 ? '' : 's'} assigned to Autopilot.`);
  const processQueue = () => runAction('/api/autopilot/process', { limit: 3 }, 'Autopilot processed the next queue batch.');
  const processSendQueue = () => runAction('/api/outreach/send-queue', { limit: 10 }, 'Approved send queue processed.');
  const syncReplies = () => runAction('/api/integrations/replies/sync', { limit: 25 }, 'Mailbox replies synchronized.');
  const prepareFollowUps = () => runAction('/api/outreach/follow-ups/prepare', { limit: 10 }, 'Due follow-ups were prepared for approval.');
  const togglePause = () => runAction('/api/autopilot/control', { action: campaignPaused ? 'resume' : 'pause' }, campaignPaused ? 'Autopilot resumed.' : 'Autopilot paused.');
  const saveCampaignSettings = () => runAction('/api/autopilot/control', { action: 'update_settings', settings: campaignSettings() }, 'Campaign workflow settings saved.');
  const cancelCampaign = () => {
    if (!window.confirm('Cancel this campaign? Pending queue items, drafts, approvals, and follow-ups will be stopped. Sent messages and history are preserved.')) return null;
    return runAction('/api/autopilot/control', { action: 'cancel' }, 'Campaign cancelled. Sent-message history was preserved.');
  };
  const reviewDraft = (queueItemId, action) => runAction('/api/autopilot/approvals', { queueItemId, action }, action === 'approve' ? 'Draft approved for later controlled sending.' : action === 'cancel' ? 'Draft cancelled before sending.' : 'Draft sent back for revision.');
  const approveStandaloneDraft = (messageId) => runAction('/api/autopilot/approvals', { messageId, action: 'approve' }, 'Draft approved for the controlled send queue.');
  const cancelStandaloneDraft = (messageId) => runAction('/api/autopilot/approvals', { messageId, action: 'cancel' }, 'Pending message cancelled before sending.');
  const approveAllVisibleDrafts = () => {
    const queueItemIds = drafts.filter(({ queueItem }) => queueItem?.status === 'draft_ready').map(({ queueItem }) => queueItem.id);
    const messageIds = drafts.filter(({ queueItem, draft }) => !queueItem && ['draft', 'scheduled'].includes(draft.status)).map(({ draft }) => draft.id);
    return runAction('/api/autopilot/approvals', { queueItemIds, messageIds, action: 'approve' }, 'Visible drafts were reviewed in bulk.');
  };

  const renderOverview = () => (
    <>
      <div className="autopilot-stats">
        <div className="stat-card"><div className="stat-icon">⌁</div><div className="stat-value">{state?.stats?.queued || 0}</div><div className="stat-label">Queued leads</div></div>
        <div className="stat-card"><div className="stat-icon">◇</div><div className="stat-value">{state?.stats?.researched || 0}</div><div className="stat-label">Researched</div></div>
        <div className="stat-card"><div className="stat-icon">✎</div><div className="stat-value">{state?.stats?.drafts || 0}</div><div className="stat-label">Drafts awaiting approval</div></div>
        <div className="stat-card"><div className="stat-icon">✓</div><div className="stat-value">{state?.stats?.interested || 0}</div><div className="stat-label">Interested prospects</div></div>
      </div>

      <div className="autopilot-columns">
        <div className="card">
          <div className="card-header"><h2>Campaign status</h2></div>
          <div className="card-body autopilot-card-stack">
            <div className="autopilot-detail"><span>Status</span><strong className={`badge ${campaignCancelled ? 'badge-red' : campaignPaused ? 'badge-yellow' : 'badge-green'}`}>{campaignCancelled ? 'Cancelled' : campaignPaused ? 'Paused' : state?.campaign ? 'Active' : 'Not configured'}</strong></div>
            <div className="autopilot-detail"><span>Mailbox</span><strong>{state?.mailbox?.status === 'connected' ? state.mailbox.email : 'Not connected'}</strong></div>
            <div className="autopilot-detail"><span>Mode</span><strong>Manual lead selection → human draft approval</strong></div>
            <div className="autopilot-detail"><span>Daily new-email limit</span><strong>{state?.stats?.sentToday || 0}/{state?.stats?.sendingLimit || dailySendLimit} used</strong></div>
            <div className="autopilot-detail"><span>Pending approvals</span><strong>{state?.stats?.pendingApprovals || 0}</strong></div>
            <div className="autopilot-detail"><span>Stuck sending records</span><strong>{state?.stats?.stuckSending || 0}</strong></div>
            <div className="autopilot-detail"><span>Sending</span><strong>Allowlisted controlled tests only until live sending is activated</strong></div>
            <div className="autopilot-actions">
              <button className="btn btn-secondary" onClick={togglePause} disabled={working || !state?.campaign || campaignCancelled}>{campaignPaused ? 'Resume' : 'Pause'}</button>
              <button className="btn btn-outline" onClick={cancelCampaign} disabled={working || !state?.campaign || campaignCancelled}>Cancel campaign</button>
              <button className="btn btn-primary" onClick={processQueue} disabled={working || !actionable || campaignPaused || campaignCancelled}>Process next batch</button>
              <button className="btn btn-outline" onClick={prepareFollowUps} disabled={working || !state?.mailbox}>Prepare due follow-ups</button>
              <button className="btn btn-outline" onClick={syncReplies} disabled={working || state?.mailbox?.status !== 'connected'}>Sync replies</button>
              <button className="btn btn-secondary" onClick={processSendQueue} disabled={working || !approvedCount}>Process approved sends</button>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h2>Needs Your Attention</h2></div>
          <div className="card-body autopilot-card-stack">
            {attention.map((item) => (
              <div className="autopilot-item" key={item.id}>
                <div><strong>{item.lead?.business_name || 'Lead'}</strong><span>{item.last_error || statusLabel(item.status)}</span></div>
                <span className={`badge ${statusClass(item.status)}`}>{statusLabel(item.status)}</span>
              </div>
            ))}
            {attentionReplies.map((reply) => (
              <div className="autopilot-item" key={reply.id}>
                <div><strong>{reply.lead?.business_name || reply.sender_email}</strong><span>{reply.classification.replaceAll('_', ' ')}</span></div>
                <span className="badge badge-green">reply</span>
              </div>
            ))}
            {!attention.length && !attentionReplies.length && <p className="autopilot-empty">No failures, replies, or drafts requiring attention.</p>}
            <div className="autopilot-detail"><span>Upcoming follow-ups</span><strong>{upcomingFollowUps.length}</strong></div>
            {upcomingFollowUps.slice(0, 5).map((message) => (
              <div className="autopilot-item" key={`followup-${message.id}`}>
                <div><strong>{message.lead?.business_name || 'Prospect'}</strong><span>Follow-up {message.follow_up_number || ''} · {message.status.replaceAll('_', ' ')} · {formatDate(message.scheduled_for)}</span></div>
                <span className="badge badge-blue">follow-up</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );

  const renderAssign = () => (
    <div className="card autopilot-assign-card">
      <div className="card-header"><h2>Assign leads manually</h2></div>
      <div className="card-body">
        <div className="autopilot-config">
          <label>Service area<input value={serviceArea} onChange={(event) => setServiceArea(event.target.value)} /></label>
          <label>Daily new-email limit<input type="number" min="1" max="100" value={dailySendLimit} onChange={(event) => setDailySendLimit(Number(event.target.value))} /></label>
          <label>Initial template
            <select value={initialMessageType} onChange={(event) => setInitialMessageType(event.target.value)}>
              {INITIAL_MESSAGE_OPTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label>Follow-up 1 (business days)<input type="number" min="1" max="60" value={followUpIntervals[0] || 4} onChange={(event) => updateFollowUpInterval(0, event.target.value)} /></label>
          <label>Follow-up 2 (business days)<input type="number" min="1" max="60" value={followUpIntervals[1] || 7} onChange={(event) => updateFollowUpInterval(1, event.target.value)} /></label>
          <label>Follow-up 3 (business days)<input type="number" min="1" max="60" value={followUpIntervals[2] || 9} onChange={(event) => updateFollowUpInterval(2, event.target.value)} /></label>
        </div>
        <div className="autopilot-actions autopilot-settings-actions">
          <button type="button" className="btn btn-outline btn-sm" onClick={saveCampaignSettings} disabled={working || !targetIndustries.length}>Save workflow settings</button>
          <span>Default cadence is approximately day 5, day 12 and day 21. Follow-ups remain human-approved before sending.</span>
        </div>
        <div className="autopilot-industries">
          {INDUSTRY_OPTIONS.map(([id, label]) => (
            <label key={id}><input type="checkbox" checked={targetIndustries.includes(id)} onChange={() => toggleIndustry(id)} />{label}</label>
          ))}
        </div>
        <div className="autopilot-lead-list">
          {unqueuedLeads.map((lead) => (
            <label className="autopilot-lead-option" key={lead.id}>
              <input type="checkbox" checked={selectedLeadIds.includes(lead.id)} onChange={() => toggleLead(lead.id)} />
              <span><strong>{lead.business_name || 'Unnamed business'}</strong><small>{lead.category || 'Uncategorized'} · {lead.email || 'No saved email'}</small></span>
            </label>
          ))}
          {!unqueuedLeads.length && <p className="autopilot-empty">No unqueued leads are available.</p>}
        </div>
        <button className="btn btn-primary" onClick={assignSelected} disabled={working || !selectedLeadIds.length || !targetIndustries.length}>Assign {selectedLeadIds.length || ''} selected lead{selectedLeadIds.length === 1 ? '' : 's'}</button>
      </div>
    </div>
  );

  const renderQueue = () => (
    <div className="autopilot-stack">
      {queueItems.map((item) => (
        <div className="card autopilot-item" key={item.id}>
          <div>
            <strong>{item.lead?.business_name || 'Lead'}</strong>
            <span>{item.stage} · attempts {item.attempts}/{item.max_attempts} · updated {formatDate(item.updated_at)}</span>
            {item.last_error && <small>{item.last_error}</small>}
          </div>
          <span className={`badge ${statusClass(item.status)}`}>{statusLabel(item.status)}</span>
        </div>
      ))}
      {!queueItems.length && <div className="card"><div className="card-body autopilot-empty">Assign leads to build the durable processing queue.</div></div>}
    </div>
  );

  const renderDrafts = () => {
    const bulkApprovableCount = drafts.filter(({ queueItem, draft }) => queueItem?.status === 'draft_ready' || (!queueItem && ['draft', 'scheduled'].includes(draft.status))).length;
    return (
    <div className="autopilot-stack">
      {bulkApprovableCount > 1 && (
        <div className="card">
          <div className="card-body autopilot-actions">
            <button type="button" className="btn btn-primary" onClick={approveAllVisibleDrafts} disabled={working}>Approve {bulkApprovableCount} visible drafts</button>
            <span className="autopilot-empty">Bulk approval still requires this explicit owner action; no message sends automatically.</span>
          </div>
        </div>
      )}
      {drafts.map(({ queueItem, draft, lead }) => {
        const itemStatus = queueItem?.status || draft.status;
        return (
        <div className="card" key={draft.id}>
          <div className="card-header autopilot-draft-header">
            <div><h2>{draft.subject || 'Untitled draft'}</h2><p>{lead?.business_name} → {draft.recipient_email || 'No recipient'}</p></div>
            <span className={`badge ${statusClass(itemStatus)}`}>{statusLabel(itemStatus)}</span>
          </div>
          <div className="card-body"><pre className="autopilot-draft-body">{draft.body}</pre></div>
          <div className="card-footer autopilot-actions">
            {queueItem?.status === 'draft_ready' && (
              <>
                <button className="btn btn-outline" onClick={() => reviewDraft(queueItem.id, 'cancel')} disabled={working}>Cancel</button>
                <button className="btn btn-secondary" onClick={() => reviewDraft(queueItem.id, 'request_revision')} disabled={working}>Request revision</button>
                <button className="btn btn-primary" onClick={() => reviewDraft(queueItem.id, 'approve')} disabled={working}>Approve draft</button>
              </>
            )}
            {!queueItem && ['draft', 'scheduled'].includes(draft.status) && (
              <>
                <button className="btn btn-outline" onClick={() => cancelStandaloneDraft(draft.id)} disabled={working}>Cancel</button>
                <button className="btn btn-primary" onClick={() => approveStandaloneDraft(draft.id)} disabled={working}>{draft.parent_message_id ? 'Approve follow-up' : 'Approve draft'}</button>
              </>
            )}
            {(queueItem?.status === 'approved' || draft.status === 'approved') && <span className="autopilot-empty">Approved for the controlled send queue. Live prospect sending remains disabled until explicitly activated.</span>}
          </div>
        </div>
        );
      })}
      {!drafts.length && <div className="card"><div className="card-body autopilot-empty">No Autopilot drafts are waiting for approval.</div></div>}
    </div>
    );
  };

  const renderReplies = () => (
    <div className="card">
      <div className="card-header"><h2>Reply monitoring</h2></div>
      <div className="card-body">
        {state?.mailbox?.status !== 'connected' && <p className="autopilot-empty">Connect Gmail or Microsoft 365 before synchronizing replies.</p>}
        {(state?.replies || []).map((reply) => (
          <div className="autopilot-item" key={reply.id}>
            <div><strong>{reply.subject || 'No subject'}</strong><span>{reply.sender_email} · {formatDate(reply.received_at)}</span></div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className={`badge ${reply.requires_attention ? 'badge-green' : 'badge-gray'}`}>{reply.classification.replaceAll('_', ' ')}</span>
              {reply.disposition === 'open' && <button className="btn btn-outline btn-sm" onClick={() => runAction('/api/outreach/replies/disposition', { replyId: reply.id, disposition: 'resolved' }, 'Reply marked resolved.')} disabled={working}>Resolve</button>}
            </div>
          </div>
        ))}
        {state?.mailbox?.status === 'connected' && !(state?.replies || []).length && <p className="autopilot-empty">No synchronized outreach replies have been recorded.</p>}
      </div>
    </div>
  );

  const renderActivity = () => (
    <div className="autopilot-stack">
      {(state?.activity || []).map((item) => (
        <div className="card autopilot-item" key={item.id}>
          <div><strong>{item.description || item.activity_type}</strong><span>{item.lead?.business_name || 'Campaign'} · {formatDate(item.created_at)}</span></div>
          <span className="badge badge-gray">{item.activity_type}</span>
        </div>
      ))}
      {!(state?.activity || []).length && <div className="card"><div className="card-body autopilot-empty">No Autopilot activity has been recorded.</div></div>}
    </div>
  );

  return (
    <AuthGuard>
      <div className="crm-layout">
        <Navigation />
        <div className="crm-main">
          <div className="crm-content autopilot-page">
            <div className="page-header autopilot-header">
              <div>
                <h1 className="page-title">Autopilot</h1>
                <p className="page-subtitle">Controlled lead research and draft generation. Autonomous sending is disabled.</p>
              </div>
              <button className="btn btn-secondary" onClick={loadState} disabled={working}>Refresh</button>
            </div>

            {notice && <div className={`autopilot-notice ${notice.type}`}>{notice.text}</div>}
            {loading ? <div className="card"><div className="card-body autopilot-empty">Loading Autopilot…</div></div> : (
              <>
                <div className="autopilot-tabs">
                  {TABS.map((tab) => <button key={tab.id} className={activeTab === tab.id ? 'btn btn-primary' : 'btn btn-outline'} onClick={() => setActiveTab(tab.id)}>{tab.label}</button>)}
                </div>
                {activeTab === 'overview' && renderOverview()}
                {activeTab === 'queue' && <>{renderAssign()}{renderQueue()}</>}
                {activeTab === 'drafts' && renderDrafts()}
                {activeTab === 'replies' && renderReplies()}
                {activeTab === 'activity' && renderActivity()}
              </>
            )}
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}
