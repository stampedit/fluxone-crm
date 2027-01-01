'use client';

import { useState, useEffect } from 'react';
import { getLeads, updateLead, deleteLead, convertLeadToClient, getLeadGroups, addLeadGroup, deleteLeadGroup, getLeadTimeline } from '@/services/supabaseService';
import Navigation from '@/components/Navigation';
import AuthGuard from '@/components/AuthGuard';
import { useRouter } from 'next/navigation';

import { PIPELINE_STAGES, normalizePipelineStatus } from '@/lib/salesPipeline';

export default function PipelinePage() {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [draggedLead, setDraggedLead] = useState(null);
  const [selectedLead, setSelectedLead] = useState(null);
  const [showDetails, setShowDetails] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [viewMode, setViewMode] = useState('kanban');
  const [selectedLeadIds, setSelectedLeadIds] = useState([]);
  const [bulkStatus, setBulkStatus] = useState('qualified');
  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [dragOverStage, setDragOverStage] = useState(null);
  const [groups, setGroups] = useState([]);
  const [selectedGroup, setSelectedGroup] = useState(null);
  const [showGroupModal, setShowGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState('#c9a96e');
  const [leadNotes, setLeadNotes] = useState({});
  const [newNote, setNewNote] = useState('');
  const [leadTags, setLeadTags] = useState({});
  const [newTag, setNewTag] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [timeline, setTimeline] = useState([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [outcomeReason, setOutcomeReason] = useState('');
  const [showMeetingModal, setShowMeetingModal] = useState(false);
  const [meetingDate, setMeetingDate] = useState('');
  const [meetingTime, setMeetingTime] = useState('');
  const [meetingType, setMeetingType] = useState('meeting');
  const [meetingNotes, setMeetingNotes] = useState('');
  const router = useRouter();

  const patchLead = (leadId, patch) => {
    setLeads(prev => prev.map(l => l.id === leadId ? { ...l, ...patch } : l));
    setSelectedLead(prev => prev && prev.id === leadId ? { ...prev, ...patch } : prev);
  };

  // Saves to the database first; local state only changes once the save succeeds.
  const saveLeadFields = async (leadId, patch) => {
    try {
      const saved = await updateLead(leadId, patch);
      patchLead(leadId, patch);
      return saved;
    } catch {
      return null;
    }
  };

  const openLeadDetails = async (lead) => {
    setSelectedLead(lead);
    setOutcomeReason(lead.status === 'won' ? (lead.won_reason || '') : lead.status === 'lost' ? (lead.lost_reason || '') : '');
    setShowDetails(true);
    setTimeline([]);
    setTimelineLoading(true);
    try {
      setTimeline(await getLeadTimeline(lead.id));
    } catch {
      setTimeline([]);
    } finally {
      setTimelineLoading(false);
    }
  };

  const updateCommercialField = (field, value) => {
    if (!selectedLead) return;
    const numericFields = ['estimated_value', 'monthly_recurring_revenue', 'proposal_value'];
    saveLeadFields(selectedLead.id, { [field]: numericFields.includes(field) ? Number(value) || 0 : value });
  };

  const fetchGroups = async () => {
    try {
      setGroups(await getLeadGroups());
    } catch {
      setGroups([]);
    }
  };

  const handleCreateGroup = async () => {
    if (!newGroupName.trim()) return;
    try {
      const group = await addLeadGroup({ name: newGroupName.trim(), color: newGroupColor });
      setGroups(prev => [...prev, group]);
      setNewGroupName('');
      setShowGroupModal(false);
    } catch {
      // DataErrorBanner shows the failure.
    }
  };

  const handleDeleteGroup = async (groupId) => {
    try {
      await deleteLeadGroup(groupId);
      setGroups(prev => prev.filter(g => g.id !== groupId));
      setLeads(prev => prev.map(l => l.group_id === groupId ? { ...l, group_id: null } : l));
      if (selectedGroup === groupId) setSelectedGroup(null);
    } catch {
      // DataErrorBanner shows the failure.
    }
  };

  const handleAssignGroup = (leadId, groupId) => saveLeadFields(leadId, { group_id: groupId || null });

  const handleAddNote = async (leadId) => {
    if (!newNote.trim()) return;
    const note = { id: Date.now().toString(), text: newNote.trim(), createdAt: new Date().toISOString() };
    const notes = [...(leadNotes[leadId] || []), note];
    if (await saveLeadFields(leadId, { note_entries: notes })) {
      setLeadNotes(prev => ({ ...prev, [leadId]: notes }));
      setNewNote('');
    }
  };

  const handleAddTag = async (leadId) => {
    if (!newTag.trim()) return;
    const tag = newTag.trim().toLowerCase().replace(/\s+/g, '-');
    const tags = [...(leadTags[leadId] || []), tag];
    if (await saveLeadFields(leadId, { tags })) {
      setLeadTags(prev => ({ ...prev, [leadId]: tags }));
      setNewTag('');
    }
  };

  const handleSetFollowUp = (leadId, date) => saveLeadFields(leadId, { follow_up_date: date || null });

  const getFollowUpStatus = (date) => {
    if (!date) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due = new Date(date);
    due.setHours(0, 0, 0, 0);
    if (due < today) return 'overdue';
    if (due.getTime() === today.getTime()) return 'today';
    return 'upcoming';
  };

  const fetchLeads = async () => {
    try {
      const result = await getLeads();
      const leadsArray = result?.success !== undefined ? (result.data || []) : (Array.isArray(result) ? result : []);
      setLeads(leadsArray);
      setLeadNotes(Object.fromEntries(leadsArray.map(l => [l.id, Array.isArray(l.note_entries) ? l.note_entries : []])));
      setLeadTags(Object.fromEntries(leadsArray.map(l => [l.id, Array.isArray(l.tags) ? l.tags : []])));
      const requestedLeadId = new URLSearchParams(window.location.search).get('lead');
      const requestedLead = requestedLeadId ? leadsArray.find((lead) => String(lead.id) === requestedLeadId) : null;
      if (requestedLead) openLeadDetails(requestedLead);
    } catch (error) {
      console.error('Error fetching leads:', error);
      setLeads([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      fetchLeads();
      fetchGroups();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const handleDragStart = (e, lead) => {
    setDraggedLead(lead);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e, stageId) => {
    e.preventDefault();
    setDragOverStage(stageId);
  };

  const handleDragLeave = () => {
    setDragOverStage(null);
  };

  const handleDrop = async (e, stageId) => {
    e.preventDefault();
    setDragOverStage(null);
    
    if (!draggedLead) return;
    
    const currentStatus = draggedLead.status?.toLowerCase() || 'new';
    if (currentStatus === stageId) return;

    const lead = draggedLead;
    setDraggedLead(null);
    await handleStatusChange(lead.id, stageId);
  };

  // Optimistic move; reverted if the database rejects it.
  const handleStatusChange = async (leadId, newStatus) => {
    const previous = leads.find(l => l.id === leadId)?.status;
    patchLead(leadId, { status: newStatus });
    try {
      await updateLead(leadId, { status: newStatus });
    } catch {
      patchLead(leadId, { status: previous });
    }
  };

  const isMobile = () => typeof window !== 'undefined' && window.innerWidth < 768;
  const dateTimeLocalValue = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const offset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 16);
  };

  const handleDeleteLead = async (leadId) => {
    if (!isMobile() && !confirm('Delete this lead permanently?')) return;
    
    try {
      await deleteLead(leadId);
      setLeads(prev => prev.filter(l => l.id !== leadId));
      setShowDetails(false);
    } catch {
      // DataErrorBanner shows the failure; the lead stays visible.
    }
  };

  const handleConvertToClient = async (lead) => {
    if (!confirm(`Convert ${lead.business_name || lead.businessName} to a paying client?`)) return;
    try {
      const client = await convertLeadToClient(lead);
      setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, status: 'client' } : l));
      setShowDetails(false);
      alert(`Converted to client: ${client?.business_name || client?.businessName || lead.business_name || lead.businessName}`);
    } catch (error) {
      console.error('Error converting lead:', error);
      alert('Error converting lead: ' + error.message);
    }
  };

  const getLeadsByStage = (stageId) => {
    return leads.filter(l => {
      const status = normalizePipelineStatus(l.status);
      const matchesStage = status === stageId;
      
      if (!matchesStage) return false;
      
      if (selectedGroup && l.group_id !== selectedGroup) return false;
      
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        return (
          (l.business_name || l.businessName || '').toLowerCase().includes(term) ||
          (l.email || '').toLowerCase().includes(term) ||
          (l.phone || '').toLowerCase().includes(term) ||
          (l.address || '').toLowerCase().includes(term)
        );
      }
      return true;
    });
  };

  const getStageCount = (stageId) => getLeadsByStage(stageId).length;
  const visibleLeads = PIPELINE_STAGES.flatMap((stage) => getLeadsByStage(stage.id))
    .filter((lead, index, array) => array.findIndex((candidate) => candidate.id === lead.id) === index);

  const toggleLeadSelection = (leadId) => {
    setSelectedLeadIds((current) => current.includes(leadId) ? current.filter((id) => id !== leadId) : [...current, leadId]);
  };

  const applyBulkStatus = async () => {
    if (!selectedLeadIds.length || bulkUpdating) return;
    setBulkUpdating(true);
    const previous = leads;
    setLeads((current) => current.map((lead) => selectedLeadIds.includes(lead.id) ? { ...lead, status: bulkStatus } : lead));
    const results = await Promise.all(selectedLeadIds.map(async (leadId) => ({ leadId, saved: await updateLead(leadId, { status: bulkStatus }).catch(() => null) })));
    const failedIds = new Set(results.filter((result) => !result.saved).map((result) => result.leadId));
    if (failedIds.size) {
      setLeads((current) => current.map((lead) => {
        if (!failedIds.has(lead.id)) return lead;
        return { ...lead, status: previous.find((candidate) => candidate.id === lead.id)?.status || lead.status };
      }));
      alert(`${failedIds.size} lead${failedIds.size === 1 ? '' : 's'} could not be updated. Successful updates were preserved.`);
      setSelectedLeadIds((current) => current.filter((id) => failedIds.has(id)));
    } else {
      setSelectedLeadIds([]);
    }
    setBulkUpdating(false);
  };

  const getTotalValue = () => {
    return leads.filter(l => normalizePipelineStatus(l.status) === 'won').length;
  };

  const getConversionRate = () => {
    if (leads.length === 0) return 0;
    const won = leads.filter(l => normalizePipelineStatus(l.status) === 'won').length;
    return ((won / leads.length) * 100).toFixed(1);
  };

  if (loading) {
    return (
      <AuthGuard>
        <div className="crm-layout">
          <Navigation />
          <div className="crm-main">
            <div className="crm-content">
              <p style={{ fontSize: '16px', color: 'var(--text-secondary)' }}>Loading pipeline...</p>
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
          <div className="crm-content">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <h1 style={{ fontSize: '28px', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 8px 0' }}>
              Lead Pipeline
            </h1>
            <p style={{ fontSize: '16px', color: 'var(--text-secondary)', margin: 0 }}>
              Drag and drop leads between stages to track progress.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <div className="card" style={{ padding: '12px 20px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Total Leads</div>
              <div style={{ fontSize: '24px', fontWeight: '700', color: 'var(--text-primary)' }}>{leads.length}</div>
            </div>
            <div className="card" style={{ padding: '12px 20px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Won</div>
              <div style={{ fontSize: '24px', fontWeight: '700', color: '#10b981' }}>{getTotalValue()}</div>
            </div>
            <div className="card" style={{ padding: '12px 20px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Conversion</div>
              <div style={{ fontSize: '24px', fontWeight: '700', color: 'var(--primary)' }}>{getConversionRate()}%</div>
            </div>
          </div>
        </div>

        <div style={{ marginBottom: '20px', display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="input"
            placeholder="Search leads by name, email, phone, or address..."
            style={{ flex: 1, minWidth: '250px', maxWidth: '500px' }}
          />
          
          {/* Group filter chips */}
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              className={`group-chip ${selectedGroup === null ? 'active' : ''}`}
              onClick={() => setSelectedGroup(null)}
            >
              All Leads
            </button>
            {groups.map(g => (
              <div key={g.id} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <button
                  className={`group-chip ${selectedGroup === g.id ? 'active' : ''}`}
                  onClick={() => setSelectedGroup(g.id)}
                  style={selectedGroup === g.id ? {} : { borderColor: g.color, color: g.color }}
                >
                  {g.name}
                </button>
                <button
                  onClick={() => handleDeleteGroup(g.id)}
                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)', fontSize: '14px', padding: '0 2px' }}
                  title="Delete group"
                >
                  ×
                </button>
              </div>
            ))}
            <button
              className="group-chip"
              onClick={() => setShowGroupModal(true)}
              style={{ borderStyle: 'dashed' }}
            >
              + New Group
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '16px' }}>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button type="button" className={viewMode === 'kanban' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'} onClick={() => setViewMode('kanban')}>Kanban</button>
            <button type="button" className={viewMode === 'list' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'} onClick={() => setViewMode('list')}>List</button>
          </div>
          {viewMode === 'list' && (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{selectedLeadIds.length} selected</span>
              <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)} className="input" style={{ width: 'auto', minWidth: '170px', padding: '7px 10px', fontSize: '12px' }}>
                {PIPELINE_STAGES.map((stage) => <option key={stage.id} value={stage.id}>Move to {stage.shortLabel}</option>)}
              </select>
              <button type="button" className="btn btn-secondary btn-sm" onClick={applyBulkStatus} disabled={!selectedLeadIds.length || bulkUpdating}>{bulkUpdating ? 'Updating...' : 'Apply to selected'}</button>
            </div>
          )}
        </div>

        {viewMode === 'kanban' && (
        <div style={{ display: 'flex', gap: '16px', overflowX: 'auto', paddingBottom: '16px', minHeight: '500px' }}>
          {PIPELINE_STAGES.map(stage => {
            const stageLeads = getLeadsByStage(stage.id);
            return (
              <div
                key={stage.id}
                onDragOver={(e) => handleDragOver(e, stage.id)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, stage.id)}
                style={{
                  minWidth: '280px',
                  flex: '1 1 280px',
                  background: dragOverStage === stage.id ? stage.bgColor : 'var(--bg-secondary)',
                  borderRadius: '12px',
                  border: dragOverStage === stage.id ? `2px dashed ${stage.color}` : '1px solid var(--border)',
                  padding: '16px',
                  transition: 'all 0.2s ease',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{
                      width: '10px',
                      height: '10px',
                      borderRadius: '50%',
                      background: stage.color
                    }} />
                    <h3 style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)', margin: 0 }}>
                      {stage.label}
                    </h3>
                  </div>
                  <span style={{
                    fontSize: '12px',
                    fontWeight: '600',
                    color: 'var(--text-muted)',
                    background: 'var(--bg-tertiary)',
                    padding: '2px 8px',
                    borderRadius: '12px'
                  }}>
                    {getStageCount(stage.id)}
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {stageLeads.length === 0 && (
                    <div style={{
                      textAlign: 'center',
                      padding: '24px 12px',
                      color: 'var(--text-muted)',
                      fontSize: '13px',
                      border: '1px dashed var(--border)',
                      borderRadius: '8px'
                    }}>
                      Drop leads here
                    </div>
                  )}
                  {stageLeads.map(lead => (
                    <div
                      key={lead.id}
                      draggable
                      onDragStart={(e) => handleDragStart(e, lead)}
                      onClick={() => openLeadDetails(lead)}
                      className="card"
                      style={{
                        cursor: 'grab',
                        transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                        borderLeft: `3px solid ${stage.color}`,
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.transform = 'translateY(-2px)';
                        e.currentTarget.style.boxShadow = '0 4px 8px rgba(0,0,0,0.08)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.transform = 'translateY(0)';
                        e.currentTarget.style.boxShadow = '';
                      }}
                    >
                      <div className="card-body" style={{ padding: '14px' }}>
                        <h4 style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)', margin: '0 0 6px 0' }}>
                          {lead.business_name || lead.businessName || 'Unknown Business'}
                        </h4>
                        {lead.phone && (
                          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '0 0 2px 0' }}>
                            📞 {lead.phone}
                          </p>
                        )}
                        {lead.email && (
                          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '0 0 2px 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            ✉️ {lead.email}
                          </p>
                        )}
                        {lead.address && (
                          <p style={{ fontSize: '12px', color: 'var(--text-muted)', margin: '4px 0 0 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            📍 {lead.address}
                          </p>
                        )}
                        {lead.follow_up_date && getFollowUpStatus(lead.follow_up_date) && (
                          <div className={`follow-up-badge ${getFollowUpStatus(lead.follow_up_date) === 'overdue' ? 'overdue' : getFollowUpStatus(lead.follow_up_date) === 'today' ? 'overdue' : 'upcoming'}`} style={{ marginTop: '6px' }}>
                            ⏰ {new Date(lead.follow_up_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                          </div>
                        )}
                        {leadTags[lead.id] && leadTags[lead.id].length > 0 && (
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '6px' }}>
                            {leadTags[lead.id].map(tag => (
                              <span key={tag} className="tag">{tag}</span>
                            ))}
                          </div>
                        )}
                        <select
                          value={normalizePipelineStatus(lead.status)}
                          onChange={(e) => {
                            e.stopPropagation();
                            handleStatusChange(lead.id, e.target.value);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="input"
                          style={{ marginTop: '8px', fontSize: '11px', padding: '2px 6px', width: '100%' }}
                        >
                          {PIPELINE_STAGES.map(s => (
                            <option key={s.id} value={s.id}>{s.label}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        )}

        {viewMode === 'list' && (
          <div className="card" style={{ marginBottom: '20px', overflow: 'hidden' }}>
            <div className="card-body" style={{ padding: 0, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '880px' }}>
                <thead>
                  <tr style={{ background: 'var(--bg-tertiary)', color: 'var(--text-muted)', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '.06em' }}>
                    <th style={{ padding: '12px', textAlign: 'left' }}><input type="checkbox" aria-label="Select all visible leads" checked={visibleLeads.length > 0 && visibleLeads.every((lead) => selectedLeadIds.includes(lead.id))} onChange={(e) => setSelectedLeadIds(e.target.checked ? visibleLeads.map((lead) => lead.id) : [])} /></th>
                    <th style={{ padding: '12px', textAlign: 'left' }}>Business</th>
                    <th style={{ padding: '12px', textAlign: 'left' }}>Stage</th>
                    <th style={{ padding: '12px', textAlign: 'left' }}>Contact</th>
                    <th style={{ padding: '12px', textAlign: 'left' }}>MRR</th>
                    <th style={{ padding: '12px', textAlign: 'left' }}>Follow-up</th>
                    <th style={{ padding: '12px', textAlign: 'left' }}>Next action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleLeads.map((lead) => (
                    <tr key={lead.id} onClick={() => openLeadDetails(lead)} style={{ borderTop: '1px solid var(--border-light)', cursor: 'pointer' }}>
                      <td style={{ padding: '12px' }} onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${lead.business_name || 'lead'}`} checked={selectedLeadIds.includes(lead.id)} onChange={() => toggleLeadSelection(lead.id)} /></td>
                      <td style={{ padding: '12px' }}><strong>{lead.business_name || 'Unknown'}</strong><br /><small style={{ color: 'var(--text-muted)' }}>{lead.city || ''}{lead.city && lead.state ? ', ' : ''}{lead.state || ''}</small></td>
                      <td style={{ padding: '12px' }} onClick={(e) => e.stopPropagation()}>
                        <select value={normalizePipelineStatus(lead.status)} onChange={(e) => handleStatusChange(lead.id, e.target.value)} className="input" style={{ minWidth: '150px', padding: '5px 8px', fontSize: '12px' }}>
                          {PIPELINE_STAGES.map((stage) => <option key={stage.id} value={stage.id}>{stage.shortLabel}</option>)}
                        </select>
                      </td>
                      <td style={{ padding: '12px' }}><small>{lead.email || lead.phone || 'No public contact'}</small></td>
                      <td style={{ padding: '12px' }}>${Number(lead.monthly_recurring_revenue || 0).toLocaleString()}</td>
                      <td style={{ padding: '12px' }}><small>{lead.follow_up_date ? new Date(lead.follow_up_date).toLocaleDateString() : '—'}</small></td>
                      <td style={{ padding: '12px' }}><small>{lead.next_action || '—'}</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {visibleLeads.length === 0 && <p style={{ padding: '24px', color: 'var(--text-muted)', textAlign: 'center' }}>No leads match the current filters.</p>}
            </div>
          </div>
        )}

        {leads.length === 0 && !loading && (
          <div className="card" style={{ textAlign: 'center', padding: '40px', marginTop: '24px' }}>
            <div className="card-body">
              <div style={{ fontSize: '48px', marginBottom: '12px' }}>📊</div>
              <h3 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--text-primary)', marginBottom: '8px' }}>
                No Leads in Pipeline Yet
              </h3>
              <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '16px' }}>
                Use the Lead Finder to search for businesses and add them to your pipeline.
              </p>
              <button
                onClick={() => router.push('/lead-finder')}
                className="btn btn-primary"
              >
                Go to Lead Finder
              </button>
            </div>
          </div>
        )}

        {showGroupModal && (
          <div className="modal-overlay" onClick={() => setShowGroupModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '400px' }}>
              <div className="card-body">
                <h2 style={{ fontSize: '20px', fontWeight: '700', marginBottom: '16px' }}>Create Lead Group</h2>
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ fontSize: '14px', fontWeight: '600', display: 'block', marginBottom: '6px' }}>Group Name</label>
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    className="input"
                    placeholder="e.g. Dental Offices, Apartment Complexes..."
                    onKeyDown={(e) => e.key === 'Enter' && handleCreateGroup()}
                    autoFocus
                  />
                </div>
                <div style={{ marginBottom: '20px' }}>
                  <label style={{ fontSize: '14px', fontWeight: '600', display: 'block', marginBottom: '6px' }}>Color</label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {['#c9a96e', '#3b82f6', '#22c55e', '#ef4444', '#a855f7', '#f59e0b', '#06b6d4'].map(c => (
                      <button
                        key={c}
                        onClick={() => setNewGroupColor(c)}
                        style={{
                          width: '32px', height: '32px', borderRadius: '8px',
                          background: c, border: newGroupColor === c ? '3px solid var(--text-primary)' : '2px solid transparent',
                          cursor: 'pointer'
                        }}
                      />
                    ))}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={handleCreateGroup} className="btn btn-primary" style={{ flex: 1 }}>Create Group</button>
                  <button onClick={() => setShowGroupModal(false)} className="btn btn-outline">Cancel</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {showDetails && selectedLead && (
          <div className="modal-overlay" onClick={() => setShowDetails(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '650px' }}>
              <div className="card-body">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
                  <div>
                    <h2 style={{ fontSize: '22px', fontWeight: '700', color: 'var(--text-primary)', margin: '0 0 4px 0' }}>
                      {selectedLead.business_name || selectedLead.businessName || 'Unknown'}
                    </h2>
                    {selectedLead.category && (
                      <span className="group-badge">{selectedLead.category}</span>
                    )}
                  </div>
                  <button onClick={() => setShowDetails(false)} className="btn btn-outline" style={{ fontSize: '12px', padding: '4px 10px' }}>
                    ✕
                  </button>
                </div>

                {/* Pipeline Status */}
                <div className="lead-detail-section">
                  <p className="lead-detail-label">Pipeline Status</p>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {PIPELINE_STAGES.map(stage => (
                      <button
                        key={stage.id}
                        onClick={() => {
                          handleStatusChange(selectedLead.id, stage.id);
                          setSelectedLead({ ...selectedLead, status: stage.id });
                        }}
                        className={normalizePipelineStatus(selectedLead.status) === stage.id ? 'btn btn-primary' : 'btn btn-outline'}
                        style={{ fontSize: '12px', padding: '4px 10px' }}
                      >
                        {stage.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Group Assignment */}
                <div className="lead-detail-section">
                  <p className="lead-detail-label">Lead Group</p>
                  <select
                    value={selectedLead.group_id || ''}
                    onChange={(e) => handleAssignGroup(selectedLead.id, e.target.value || null)}
                    className="select"
                    style={{ maxWidth: '300px' }}
                  >
                    <option value="">No Group</option>
                    {groups.map(g => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>

                {/* Follow-up Reminder */}
                <div className="lead-detail-section">
                  <p className="lead-detail-label">Follow-up Reminder</p>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="date"
                      value={selectedLead.follow_up_date || followUpDate}
                      onChange={(e) => {
                        setFollowUpDate(e.target.value);
                        handleSetFollowUp(selectedLead.id, e.target.value);
                      }}
                      className="input"
                      style={{ maxWidth: '200px' }}
                    />
                    {selectedLead.follow_up_date && getFollowUpStatus(selectedLead.follow_up_date) && (
                      <span className={`follow-up-badge ${getFollowUpStatus(selectedLead.follow_up_date) === 'overdue' || getFollowUpStatus(selectedLead.follow_up_date) === 'today' ? 'overdue' : 'upcoming'}`}>
                        {getFollowUpStatus(selectedLead.follow_up_date) === 'overdue' ? 'Overdue' : getFollowUpStatus(selectedLead.follow_up_date) === 'today' ? 'Due Today' : 'Upcoming'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Commercial details */}
                <div className="lead-detail-section">
                  <p className="lead-detail-label">Sales Details</p>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
                    <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Industry
                      <input key={`industry-${selectedLead.id}`} type="text" defaultValue={selectedLead.industry || selectedLead.category || ''} onBlur={(e) => updateCommercialField('industry', e.target.value)} className="input" placeholder="Commercial office" />
                    </label>
                    <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Estimated contract value
                      <input key={`estimated-${selectedLead.id}-${selectedLead.estimated_value || 0}`} type="number" min="0" step="50" defaultValue={selectedLead.estimated_value || 0} onBlur={(e) => updateCommercialField('estimated_value', e.target.value)} className="input" />
                    </label>
                    <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Monthly recurring revenue
                      <input key={`mrr-${selectedLead.id}-${selectedLead.monthly_recurring_revenue || 0}`} type="number" min="0" step="50" defaultValue={selectedLead.monthly_recurring_revenue || 0} onBlur={(e) => updateCommercialField('monthly_recurring_revenue', e.target.value)} className="input" />
                    </label>
                    <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Proposal value
                      <input key={`proposal-${selectedLead.id}-${selectedLead.proposal_value || 0}`} type="number" min="0" step="50" defaultValue={selectedLead.proposal_value || 0} onBlur={(e) => updateCommercialField('proposal_value', e.target.value)} className="input" />
                    </label>
                    <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Walkthrough / meeting time
                      <input key={`walkthrough-${selectedLead.id}-${selectedLead.walkthrough_at || ''}`} type="datetime-local" defaultValue={dateTimeLocalValue(selectedLead.walkthrough_at)} onBlur={(e) => updateCommercialField('walkthrough_at', e.target.value ? new Date(e.target.value).toISOString() : null)} className="input" />
                    </label>
                    <label style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Proposal sent date
                      <input key={`proposal-date-${selectedLead.id}-${selectedLead.proposal_sent_at || ''}`} type="date" defaultValue={selectedLead.proposal_sent_at ? new Date(selectedLead.proposal_sent_at).toISOString().slice(0, 10) : ''} onBlur={(e) => updateCommercialField('proposal_sent_at', e.target.value ? new Date(`${e.target.value}T12:00:00`).toISOString() : null)} className="input" />
                    </label>
                    <label style={{ gridColumn: 'span 2', fontSize: '12px', color: 'var(--text-secondary)' }}>
                      Next action
                      <input key={`next-action-${selectedLead.id}`} type="text" defaultValue={selectedLead.next_action || ''} onBlur={(e) => updateCommercialField('next_action', e.target.value)} className="input" placeholder="Call after walkthrough, send proposal, confirm decision..." />
                    </label>
                  </div>
                </div>

                {(normalizePipelineStatus(selectedLead.status) === 'won' || normalizePipelineStatus(selectedLead.status) === 'lost') && (
                  <div className="lead-detail-section">
                    <p className="lead-detail-label">{normalizePipelineStatus(selectedLead.status) === 'won' ? 'Won reason' : 'Lost reason'}</p>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        type="text"
                        value={outcomeReason}
                        onChange={(e) => setOutcomeReason(e.target.value)}
                        className="input"
                        placeholder={normalizePipelineStatus(selectedLead.status) === 'won' ? 'Why did they choose MCS?' : 'Why was the contract lost?'}
                      />
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => updateCommercialField(normalizePipelineStatus(selectedLead.status) === 'won' ? 'won_reason' : 'lost_reason', outcomeReason)}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                )}

                {/* Contact Info */}
                <div className="lead-detail-section">
                  <p className="lead-detail-label">Contact Information</p>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <p className="lead-detail-value">📞 {selectedLead.phone || 'N/A'}</p>
                    </div>
                    <div>
                      <p className="lead-detail-value">✉️ {selectedLead.email || 'N/A'}</p>
                    </div>
                    <div style={{ gridColumn: 'span 2' }}>
                      <p className="lead-detail-value">📍 {selectedLead.address || 'N/A'}</p>
                    </div>
                    {selectedLead.website && (
                      <div style={{ gridColumn: 'span 2' }}>
                        <p className="lead-detail-value">🌐 <a href={selectedLead.website.startsWith('http') ? selectedLead.website : `https://${selectedLead.website}`} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--primary)' }}>{selectedLead.website}</a></p>
                      </div>
                    )}
                    {selectedLead.rating && (
                      <div>
                        <p className="lead-detail-value">⭐ {selectedLead.rating} {selectedLead.rating_count ? `(${selectedLead.rating_count} reviews)` : ''}</p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Tags */}
                <div className="lead-detail-section">
                  <p className="lead-detail-label">Tags</p>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                    {(leadTags[selectedLead.id] || []).map(tag => (
                      <span key={tag} className="tag">{tag}</span>
                    ))}
                    {(leadTags[selectedLead.id] || []).length === 0 && (
                      <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No tags yet</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="text"
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      className="input"
                      placeholder="Add a tag (e.g. hot, follow-up, big-account)..."
                      style={{ fontSize: '13px' }}
                      onKeyDown={(e) => e.key === 'Enter' && handleAddTag(selectedLead.id)}
                    />
                    <button onClick={() => handleAddTag(selectedLead.id)} className="btn btn-outline btn-sm">Add Tag</button>
                  </div>
                </div>

                {/* Notes */}
                <div className="lead-detail-section">
                  <p className="lead-detail-label">Notes</p>
                  <div style={{ marginBottom: '8px' }}>
                    {(leadNotes[selectedLead.id] || []).map(note => (
                      <div key={note.id} className="note-item">
                        <p className="note-text">{note.text}</p>
                        <p className="note-meta">{new Date(note.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
                      </div>
                    ))}
                    {(leadNotes[selectedLead.id] || []).length === 0 && (
                      <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No notes yet</p>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="text"
                      value={newNote}
                      onChange={(e) => setNewNote(e.target.value)}
                      className="input"
                      placeholder="Add a note about this lead..."
                      style={{ fontSize: '13px' }}
                      onKeyDown={(e) => e.key === 'Enter' && handleAddNote(selectedLead.id)}
                    />
                    <button onClick={() => handleAddNote(selectedLead.id)} className="btn btn-outline btn-sm">Add Note</button>
                  </div>
                </div>

                {/* Communication and sales timeline */}
                <div className="lead-detail-section">
                  <p className="lead-detail-label">Communication History</p>
                  {timelineLoading ? (
                    <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Loading complete lead timeline...</p>
                  ) : timeline.length === 0 ? (
                    <p style={{ fontSize: '13px', color: 'var(--text-muted)' }}>No outreach, replies or sales activity recorded yet.</p>
                  ) : (
                    <div style={{ maxHeight: '280px', overflowY: 'auto', paddingRight: '4px' }}>
                      {timeline.map((item) => (
                        <div key={item.id} style={{ borderLeft: `3px solid ${item.type === 'reply' ? 'var(--success)' : item.type === 'message' ? 'var(--primary)' : 'var(--border)'}`, padding: '8px 0 8px 12px', marginBottom: '8px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'baseline' }}>
                            <strong style={{ fontSize: '12px', color: 'var(--text-primary)', textTransform: 'capitalize' }}>{item.title}</strong>
                            <small style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{item.timestamp ? new Date(item.timestamp).toLocaleString() : ''}</small>
                          </div>
                          {item.subject && <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '4px 0 0', fontWeight: 600 }}>{item.subject}</p>}
                          {item.body && <p style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{String(item.body).slice(0, 260)}{String(item.body).length > 260 ? '…' : ''}</p>}
                          <small style={{ display: 'block', color: 'var(--text-muted)', fontSize: '11px', marginTop: '4px' }}>
                            {[item.provider, item.status, item.sender ? `from ${item.sender}` : '', item.recipient ? `to ${item.recipient}` : ''].filter(Boolean).join(' · ')}
                          </small>
                          {item.error && <small style={{ display: 'block', color: 'var(--error)', fontSize: '11px', marginTop: '3px' }}>{item.error}</small>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div style={{ display: 'flex', gap: '8px', borderTop: '1px solid var(--border)', paddingTop: '16px', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => handleConvertToClient(selectedLead)}
                    className="btn btn-success"
                    style={{ flex: 1 }}
                  >
                    Convert to Client
                  </button>
                  <button
                    onClick={() => router.push(`/messages?lead=${selectedLead.id}`)}
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                  >
                    Send Message
                  </button>
                  <button
                    onClick={() => {
                      setMeetingDate('');
                      setMeetingTime('');
                      setMeetingType('meeting');
                      setMeetingNotes('');
                      setShowMeetingModal(true);
                    }}
                    className="btn btn-outline"
                  >
                    Book Meeting
                  </button>
                  <button
                    onClick={() => handleDeleteLead(selectedLead.id)}
                    className="btn btn-outline"
                    style={{ color: 'var(--error)', borderColor: 'var(--error)' }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Book Meeting Modal */}
        {showMeetingModal && selectedLead && (
          <div className="modal-overlay" onClick={() => setShowMeetingModal(false)}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '450px' }}>
              <div className="card-body">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
                  <div>
                    <h2 style={{ fontSize: '20px', fontWeight: '700', margin: '0 0 4px 0' }}>Book a Meeting</h2>
                    <p style={{ fontSize: '14px', color: 'var(--text-secondary)', margin: '0' }}>
                      {selectedLead.business_name || selectedLead.businessName || 'Unknown'}
                    </p>
                  </div>
                  <button onClick={() => setShowMeetingModal(false)} className="btn btn-outline btn-sm">✕</button>
                </div>

                <div style={{ marginBottom: '16px' }}>
                  <label style={{ fontSize: '14px', fontWeight: '600', display: 'block', marginBottom: '6px' }}>Type</label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      onClick={() => setMeetingType('meeting')}
                      className={meetingType === 'meeting' ? 'btn btn-primary' : 'btn btn-outline'}
                      style={{ fontSize: '13px' }}
                    >
                      Meeting
                    </button>
                    <button
                      onClick={() => setMeetingType('walkthrough')}
                      className={meetingType === 'walkthrough' ? 'btn btn-primary' : 'btn btn-outline'}
                      style={{ fontSize: '13px' }}
                    >
                      Walkthrough
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2" style={{ gap: '16px', marginBottom: '16px' }}>
                  <div>
                    <label style={{ fontSize: '14px', fontWeight: '600', display: 'block', marginBottom: '6px' }}>Date</label>
                    <input
                      type="date"
                      value={meetingDate}
                      onChange={(e) => setMeetingDate(e.target.value)}
                      className="input"
                      min={new Date().toISOString().split('T')[0]}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '14px', fontWeight: '600', display: 'block', marginBottom: '6px' }}>Time</label>
                    <input
                      type="time"
                      value={meetingTime}
                      onChange={(e) => setMeetingTime(e.target.value)}
                      className="input"
                    />
                  </div>
                </div>

                <div style={{ marginBottom: '20px' }}>
                  <label style={{ fontSize: '14px', fontWeight: '600', display: 'block', marginBottom: '6px' }}>Notes (optional)</label>
                  <textarea
                    value={meetingNotes}
                    onChange={(e) => setMeetingNotes(e.target.value)}
                    className="textarea"
                    rows={3}
                    placeholder="What is this meeting about?"
                  />
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={async () => {
                      if (!meetingDate) return;
                      const dateTime = meetingTime ? `${meetingDate}T${meetingTime}` : meetingDate;
                      const newStatus = 'walkthrough_scheduled';
                      
                      const saved = await saveLeadFields(selectedLead.id, {
                        status: newStatus,
                        walkthrough_at: new Date(dateTime).toISOString(),
                        follow_up_date: dateTime,
                        next_action: meetingType === 'walkthrough' ? 'Complete walkthrough and prepare proposal' : 'Complete meeting and agree on next step',
                        schedule_notes: meetingNotes
                      });
                      if (saved) setShowMeetingModal(false);
                    }}
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    disabled={!meetingDate}
                  >
                    Confirm Meeting
                  </button>
                  <button onClick={() => setShowMeetingModal(false)} className="btn btn-outline">
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
          </div>
        </div>
      </div>
    </AuthGuard>
  );
}
