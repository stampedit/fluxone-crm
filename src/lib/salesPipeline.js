export const PIPELINE_STAGES = [
  { id: 'new', label: 'New lead', shortLabel: 'New', color: '#6b7280', bgColor: '#f3f4f6' },
  { id: 'qualified', label: 'Qualified', shortLabel: 'Qualified', color: '#475569', bgColor: '#f1f5f9' },
  { id: 'contacted', label: 'Contacted', shortLabel: 'Contacted', color: '#3b82f6', bgColor: '#eff6ff' },
  { id: 'responded', label: 'Responded', shortLabel: 'Responded', color: '#0ea5e9', bgColor: '#f0f9ff' },
  { id: 'interested', label: 'Interested', shortLabel: 'Interested', color: '#06b6d4', bgColor: '#ecfeff' },
  { id: 'walkthrough_scheduled', label: 'Walkthrough or meeting scheduled', shortLabel: 'Walkthrough', color: '#f59e0b', bgColor: '#fffbeb' },
  { id: 'proposal_sent', label: 'Proposal sent', shortLabel: 'Proposal', color: '#8b5cf6', bgColor: '#f5f3ff' },
  { id: 'negotiation', label: 'Negotiation', shortLabel: 'Negotiation', color: '#d946ef', bgColor: '#fdf4ff' },
  { id: 'won', label: 'Contract won', shortLabel: 'Won', color: '#22c55e', bgColor: '#f0fdf4' },
  { id: 'lost', label: 'Contract lost', shortLabel: 'Lost', color: '#ef4444', bgColor: '#fef2f2' },
];

const LEGACY_STATUS_MAP = {
  lead: 'new',
  'no email found': 'new',
  meeting: 'walkthrough_scheduled',
  meeting_booked: 'walkthrough_scheduled',
  walkthrough: 'walkthrough_scheduled',
  walkthrough_booked: 'walkthrough_scheduled',
  client: 'won',
  customer: 'won',
  contract_won: 'won',
  contract_lost: 'lost',
};

export function normalizePipelineStatus(status) {
  const raw = String(status || 'new').trim().toLowerCase();
  const mapped = LEGACY_STATUS_MAP[raw] || raw;
  return PIPELINE_STAGES.some((stage) => stage.id === mapped) ? mapped : 'new';
}

export function pipelineStage(status) {
  const id = normalizePipelineStatus(status);
  return PIPELINE_STAGES.find((stage) => stage.id === id) || PIPELINE_STAGES[0];
}

const STAGE_RANK = {
  new: 0,
  qualified: 1,
  contacted: 2,
  responded: 3,
  interested: 4,
  walkthrough_scheduled: 5,
  proposal_sent: 6,
  negotiation: 7,
  won: 8,
  lost: 8,
};

export function pipelineStageRank(status) {
  return STAGE_RANK[normalizePipelineStatus(status)] ?? 0;
}

export function isClosedPipelineStatus(status) {
  return ['won', 'lost'].includes(normalizePipelineStatus(status));
}

export function isActivePipelineStatus(status) {
  return !isClosedPipelineStatus(status);
}
