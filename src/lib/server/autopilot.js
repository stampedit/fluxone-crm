import { generateMessage, normalizeLead } from '@/services/messageGenerator';
import { getServiceSupabase } from '@/lib/server/microsoftGraph';
import { getSelectedMailboxConnection } from '@/lib/server/mailboxProviders';
import { getWorkspaceSenderIdentity, senderMessageOptions } from '@/lib/server/senderIdentity';
import { safeFetch } from '@/lib/server/safeFetch';

const CAMPAIGN_NAME = 'MCS Autopilot — Sioux Falls';
const DEFAULT_INDUSTRIES = [
  'property_management',
  'apartment_complexes',
  'commercial_offices',
  'car_dealerships',
  'contractors',
  'industrial_facilities',
  'medical_offices',
  'dental_offices',
  'fitness_centers',
  'retail_stores',
  'restaurants',
  'financial_institutions',
  'educational_facilities',
];
const INDUSTRY_KEYWORDS = {
  property_management: ['property management', 'property manager', 'real estate', 'rental'],
  apartment_complexes: ['apartment', 'residential', 'housing', 'multi-family', 'multifamily'],
  commercial_offices: ['office', 'corporate', 'business park', 'professional'],
  car_dealerships: ['dealer', 'dealership', 'auto', 'automotive', 'cars'],
  contractors: ['contractor', 'construction', 'builder', 'remodel', 'roofing', 'plumbing', 'electric'],
  industrial_facilities: ['industrial', 'warehouse', 'factory', 'manufacturing', 'distribution'],
  medical_offices: ['medical', 'clinic', 'healthcare', 'physician', 'urgent care'],
  dental_offices: ['dental', 'dentist', 'orthodont', 'oral surgery'],
  fitness_centers: ['fitness', 'gym', 'health club', 'athletic', 'training center', 'yoga'],
  retail_stores: ['retail', 'store', 'shop', 'boutique', 'showroom', 'grocery'],
  restaurants: ['restaurant', 'cafe', 'coffee', 'bar and grill', 'dining', 'bakery'],
  financial_institutions: ['bank', 'credit union', 'financial', 'wealth management'],
  educational_facilities: ['school', 'academy', 'education', 'learning center', 'college', 'daycare'],
};
const DEFAULT_FOLLOW_UP_INTERVALS = [4, 7, 9];
const INITIAL_MESSAGE_TYPES = ['initial', 'shortDirect', 'walkthroughInvite', 'backupOffer'];
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const STRICT_EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const BAD_EMAIL_PARTS = ['noreply', 'no-reply', 'example.', 'domain.', 'sentry', 'wixpress', '.png', '.jpg', '.svg', 'schema.org', 'w3.org'];
const FETCH_OPTIONS = {
  headers: {
    'User-Agent': 'FluxOneBot/1.0 (+business research)',
    Accept: 'text/html,application/xhtml+xml',
  },
  timeoutMs: 8000,
  maxBytes: 750 * 1024,
  maxRedirects: 2,
};

const now = () => new Date().toISOString();
const asArray = (value) => (Array.isArray(value) ? value : []);
const domainFrom = (value) => {
  try {
    const url = /^https?:\/\//i.test(value || '') ? new URL(value) : new URL(`https://${value}`);
    return url.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
};
const normalizeEmails = (values) => [...new Set(asArray(values).map((value) => String(value).toLowerCase().trim()))]
  .filter((email) => STRICT_EMAIL_RE.test(email) && email.length <= 80 && !BAD_EMAIL_PARTS.some((part) => email.includes(part)));

export function extractPublicContacts(html, source = 'website') {
  const text = String(html || '');
  const mailto = [...text.matchAll(/mailto:([^"'?\s>]+)/gi)].map((match) => decodeURIComponent(match[1]));
  return normalizeEmails([...mailto, ...(text.match(EMAIL_RE) || [])]).map((email) => ({
    email,
    source,
    confidence: mailto.includes(email) ? 0.9 : 0.65,
  }));
}

export function summarizeResearch(lead, page = null) {
  const domain = domainFrom(lead.website);
  const title = page?.text?.match(/<title[^>]*>([^<]{1,160})<\/title>/i)?.[1]?.trim() || '';
  return {
    businessName: lead.business_name || '',
    website: lead.website || '',
    domain,
    category: lead.category || '',
    city: lead.city || '',
    state: lead.state || '',
    rating: Number(lead.rating || 0),
    reviews: Number(lead.reviews_count || 0),
    pageTitle: title,
    pageFetched: Boolean(page?.ok),
    researchedAt: now(),
  };
}

export function qualifyLead(lead, research, contacts, campaign = {}) {
  const haystack = [
    lead.business_name, lead.category, lead.industry, lead.address, lead.city, lead.state,
    research?.pageTitle, research?.domain,
  ].filter(Boolean).join(' ').toLowerCase();
  const targets = asArray(campaign.target_industries?.length ? campaign.target_industries : DEFAULT_INDUSTRIES);
  const matched = targets.filter((target) => asArray(INDUSTRY_KEYWORDS[target]).some((keyword) => haystack.includes(keyword)));
  const area = String(campaign.service_area || 'Sioux Falls, SD').toLowerCase();
  const city = area.split(',')[0]?.trim();
  const state = area.split(',')[1]?.trim();
  const locationText = `${lead.city || ''} ${lead.state || ''} ${lead.address || ''}`.toLowerCase();
  const inArea = !city || locationText.includes(city) || (state && locationText.includes(state));
  const hasContact = Boolean(lead.email || contacts.length);
  const score = Math.min(100,
    (matched.length ? 45 : 0) +
    (inArea ? 20 : 0) +
    (hasContact ? 20 : 0) +
    (lead.website || research?.website ? 10 : 0) +
    (Number(lead.reviews_count || research?.reviews || 0) > 0 ? 5 : 0));
  const reasons = [];
  if (matched.length) reasons.push(`Matches target industry: ${matched.join(', ')}`);
  if (inArea) reasons.push(`Appears to serve the ${campaign.service_area || 'Sioux Falls, SD'} area`);
  if (hasContact) reasons.push('A public contact path was found');
  if (!hasContact) reasons.push('No usable public email/contact was found');
  return { score, qualified: score >= 65 && hasContact, matchedIndustries: matched, inArea, hasContact, reasons };
}

const defaultFetchPage = (website) => {
  if (!website) return Promise.resolve({ ok: false, status: 0, url: '', text: '' });
  const url = /^https?:\/\//i.test(website) ? website : `https://${website}`;
  return safeFetch(url, FETCH_OPTIONS);
};

const defaultHunterLookup = async (domain) => {
  const key = process.env.HUNTER_API_KEY;
  if (!domain || !key || key === 'your_hunter_api_key') return [];
  const params = new URLSearchParams({ domain, api_key: key, limit: '5' });
  const response = await fetch(`https://api.hunter.io/v2/domain-search?${params}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return [];
  const body = await response.json().catch(() => ({}));
  return normalizeEmails(asArray(body?.data?.emails).map((item) => item.value)).map((email) => ({
    email,
    source: 'hunter',
    confidence: 0.8,
  }));
};

export async function discoverContacts(lead, { fetchPage = defaultFetchPage, hunterLookup = defaultHunterLookup } = {}) {
  const contacts = [];
  const page = await fetchPage(lead.website).catch(() => ({ ok: false, text: '', url: '' }));
  if (page?.ok) contacts.push(...extractPublicContacts(page.text, 'website'));
  const hunter = await hunterLookup(domainFrom(lead.website)).catch(() => []);
  contacts.push(...asArray(hunter));
  if (lead.email) contacts.push({ email: String(lead.email).toLowerCase(), source: 'lead_record', confidence: 1 });
  const unique = new Map();
  for (const contact of contacts) {
    if (!contact?.email || !STRICT_EMAIL_RE.test(contact.email)) continue;
    unique.set(contact.email, contact);
  }
  return { contacts: [...unique.values()], page };
}

const normalizeFollowUpIntervals = (value) => {
  const intervals = asArray(value).map(Number).filter((item) => Number.isInteger(item) && item >= 1 && item <= 60).slice(0, 5);
  return intervals.length ? intervals : DEFAULT_FOLLOW_UP_INTERVALS;
};
const normalizeInitialMessageType = (value) => INITIAL_MESSAGE_TYPES.includes(value) ? value : 'initial';
const campaignConfigUpdates = (config = {}) => {
  const targetIndustries = asArray(config.targetIndustries).length ? config.targetIndustries : DEFAULT_INDUSTRIES;
  const followUpIntervals = normalizeFollowUpIntervals(config.followUpIntervals);
  return {
    service_area: String(config.serviceArea || 'Sioux Falls, SD').slice(0, 120),
    target_industries: targetIndustries,
    discovery_mode: 'manual',
    outreach_mode: 'human_approval',
    daily_send_limit: Math.min(Math.max(Number(config.dailySendLimit) || 10, 1), 100),
    follow_up_intervals_business_days: followUpIntervals,
    max_follow_ups: Math.min(followUpIntervals.length, 5),
    initial_message_type: normalizeInitialMessageType(config.initialMessageType),
    updated_at: now(),
  };
};

export async function ensureAutopilotCampaign(client, accountId, config = {}) {
  const { data: existing, error } = await client
    .from('lead_campaigns')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', CAMPAIGN_NAME)
    .maybeSingle();
  if (error) throw error;
  const updates = campaignConfigUpdates(config);
  if (!existing || existing.status === 'cancelled') {
    updates.status = 'active';
    updates.autopilot_enabled = true;
  }
  if (existing) {
    const { data, error: updateError } = await client
      .from('lead_campaigns')
      .update(updates)
      .eq('id', existing.id)
      .eq('account_id', accountId)
      .select()
      .single();
    if (updateError) throw updateError;
    return data;
  }
  const { data, error: insertError } = await client
    .from('lead_campaigns')
    .insert({
      account_id: accountId,
      name: CAMPAIGN_NAME,
      description: 'Controlled draft generation for manually selected MCS prospects. No autonomous sending.',
      ...updates,
    })
    .select()
    .single();
  if (insertError) throw insertError;
  return data;
}

export async function assignLeadsToAutopilot({ client, accountId, leadIds, config = {} }) {
  const campaign = await ensureAutopilotCampaign(client, accountId, config);
  const { error: requeueError } = await client
    .from('autopilot_queue_items')
    .update({ status: 'queued', stage: 'queued', attempts: 0, claimed_at: null, claimed_by: null, draft_message_id: null, last_error: null, updated_at: now() })
    .eq('account_id', accountId)
    .eq('campaign_id', campaign.id)
    .eq('status', 'skipped')
    .eq('stage', 'cancelled')
    .in('lead_id', leadIds);
  if (requeueError) throw requeueError;
  const { data, error } = await client.rpc('enqueue_autopilot_leads', {
    p_account_id: accountId,
    p_campaign_id: campaign.id,
    p_lead_ids: leadIds,
  });
  if (error) throw error;
  return { campaign, inserted: Number(data || 0) };
}

const recordActivity = async (service, { accountId, leadId, type, description, metadata = {} }) => {
  await service.from('lead_activities').insert({
    account_id: accountId,
    lead_id: leadId,
    activity_type: type,
    description,
    metadata,
  });
};

const setQueueStatus = async (service, item, updates) => {
  const { error } = await service
    .from('autopilot_queue_items')
    .update({ ...updates, updated_at: now() })
    .eq('id', item.id)
    .eq('account_id', item.account_id);
  if (error) throw error;
};

export async function processAutopilotQueue({
  accountId,
  userId = null,
  limit = 1,
  fetchPage,
  hunterLookup,
} = {}) {
  const service = getServiceSupabase();
  const { data: claimed, error: claimError } = await service.rpc('claim_autopilot_queue_items', {
    p_account_id: accountId,
    p_limit: Math.min(Math.max(Number(limit) || 1, 1), 10),
  });
  if (claimError) throw claimError;
  const items = asArray(claimed);
  if (!items.length) return { processed: 0, results: [] };

  const { data: leads, error: leadError } = await service
    .from('leads')
    .select('*')
    .eq('account_id', accountId)
    .in('id', items.map((item) => item.lead_id));
  if (leadError) throw leadError;
  const { data: campaign, error: campaignError } = await service
    .from('lead_campaigns')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', items[0].campaign_id)
    .single();
  if (campaignError) throw campaignError;
  let selectedMailbox = null;
  try {
    selectedMailbox = await getSelectedMailboxConnection(accountId);
  } catch {
    selectedMailbox = null;
  }
  const senderIdentity = await getWorkspaceSenderIdentity(accountId).catch(() => null);
  const outreachIdentity = senderMessageOptions(senderIdentity || {}, {
    postalAddress: senderIdentity?.mailing_address || process.env.MCS_POSTAL_ADDRESS || '',
  });

  const results = [];
  for (const item of items) {
    const lead = leads.find((candidate) => candidate.id === item.lead_id);
    try {
      if (!lead) throw new Error('Queued lead no longer exists');
      const { contacts, page } = await discoverContacts(lead, { fetchPage, hunterLookup });
      const research = summarizeResearch(lead, page);
      const qualification = qualifyLead(lead, research, contacts, campaign);
      await setQueueStatus(service, item, {
        status: qualification.qualified ? 'qualified' : 'skipped',
        stage: 'qualification',
        research,
        contacts,
        qualification,
        last_error: qualification.qualified ? null : qualification.reasons.join('; '),
      });
      await recordActivity(service, {
        accountId,
        leadId: item.lead_id,
        type: qualification.qualified ? 'autopilot_qualified' : 'autopilot_skipped',
        description: qualification.qualified
          ? `Qualified for outreach with score ${qualification.score}.`
          : `Skipped: ${qualification.reasons.join('; ')}`,
        metadata: { score: qualification.score, contacts: contacts.length, queue_item_id: item.id },
      });
      if (!qualification.qualified) {
        results.push({ id: item.id, status: 'skipped' });
        continue;
      }

      if (!selectedMailbox?.email) {
        throw new Error('Connect and explicitly choose a Gmail or Microsoft mailbox before generating outreach drafts. FluxOne will not use an inaccurate sender identity.');
      }
      const recipient = contacts.find((contact) => contact.source !== 'hunter')?.email || contacts[0]?.email || lead.email;
      const generated = generateMessage(lead, {
        tone: 'professional',
        angle: 'specificService',
        messageType: campaign.initial_message_type || 'initial',
        ...outreachIdentity,
        senderCity: 'Sioux Falls',
      });
      await setQueueStatus(service, item, { status: 'drafting', stage: 'draft', last_error: null });
      const draftPayload = {
        account_id: accountId,
        lead_id: item.lead_id,
        campaign_id: item.campaign_id,
        subject: generated.subject,
        body: generated.body,
        template_id: generated.meta?.industry || 'mcs-universal',
        status: 'draft',
        recipient_email: recipient || '',
        sender_email: selectedMailbox.email,
        direction: 'outbound',
        provider: 'manual',
        created_by: userId,
      };
      const draftQuery = item.draft_message_id
        ? service.from('lead_messages').update(draftPayload)
          .eq('account_id', accountId)
          .eq('id', item.draft_message_id)
          .eq('status', 'draft')
        : service.from('lead_messages').insert(draftPayload);
      const { data: draft, error: draftError } = await draftQuery
        .select('id,subject,body,status,recipient_email')
        .single();
      if (draftError) throw draftError;
      await setQueueStatus(service, item, {
        status: 'draft_ready',
        stage: 'approval',
        draft_message_id: draft.id,
        last_error: null,
      });
      await recordActivity(service, {
        accountId,
        leadId: item.lead_id,
        type: 'autopilot_draft_ready',
        description: 'Draft generated and is waiting for human approval.',
        metadata: { queue_item_id: item.id, draft_message_id: draft.id },
      });
      results.push({ id: item.id, status: 'draft_ready', draft });
    } catch (error) {
      const failed = item.attempts >= item.max_attempts;
      await setQueueStatus(service, item, {
        status: failed ? 'failed' : 'queued',
        stage: failed ? 'failed' : 'queued',
        claimed_at: null,
        last_error: error?.message || 'Autopilot processing failed',
      });
      await recordActivity(service, {
        accountId,
        leadId: item.lead_id,
        type: failed ? 'autopilot_failed' : 'autopilot_retry_queued',
        description: error?.message || 'Autopilot processing failed',
        metadata: { queue_item_id: item.id, attempts: item.attempts },
      });
      results.push({ id: item.id, status: failed ? 'failed' : 'queued', error: error?.message });
    }
  }
  return { processed: results.length, results };
}

export async function getAutopilotState({ client, accountId }) {
  const [{ data: campaigns, error: campaignError }, { data: queue, error: queueError }, { data: leads, error: leadError }, { data: activities, error: activityError }, { data: mailboxes, error: mailboxError }, { data: replies, error: replyError }, { data: messages, error: messageError }] = await Promise.all([
    client.from('lead_campaigns').select('*').eq('account_id', accountId).eq('name', CAMPAIGN_NAME).order('created_at', { ascending: false }),
    client.from('autopilot_queue_items').select('*').eq('account_id', accountId).order('created_at', { ascending: false }),
    client.from('leads').select('*').eq('account_id', accountId).order('created_at', { ascending: false }),
    client.from('lead_activities').select('*').eq('account_id', accountId).order('created_at', { ascending: false }).limit(150),
    client.from('mailbox_connections').select('provider,email,display_name,status,is_primary,access_token_expires_at,last_sync_at').eq('account_id', accountId).order('provider', { ascending: true }),
    client.from('outreach_replies').select('*').eq('account_id', accountId).order('received_at', { ascending: false }).limit(50),
    client.from('lead_messages').select('*').eq('account_id', accountId).order('created_at', { ascending: false }).limit(250),
  ]);
  for (const error of [campaignError, queueError, leadError, activityError, mailboxError, replyError, messageError]) if (error) throw error;
  const draftIds = asArray(queue).map((item) => item.draft_message_id).filter(Boolean);
  const { data: drafts, error: draftError } = draftIds.length
    ? await client.from('lead_messages').select('*').eq('account_id', accountId).in('id', draftIds)
    : { data: [], error: null };
  if (draftError) throw draftError;
  const leadById = new Map(asArray(leads).map((lead) => [lead.id, lead]));
  const draftById = new Map(asArray(drafts).map((draft) => [draft.id, draft]));
  const queuedLeadIds = new Set(asArray(queue).map((item) => item.lead_id));
  const items = asArray(queue).map((item) => ({ ...item, lead: leadById.get(item.lead_id) || null, draft: draftById.get(item.draft_message_id) || null }));
  const campaign = asArray(campaigns)[0] || null;
  const today = new Date().toDateString();
  const followUps = asArray(messages).filter((message) => message.parent_message_id && ['scheduled', 'draft', 'approved'].includes(message.status))
    .map((message) => ({ ...message, lead: leadById.get(message.lead_id) || null }));
  const queueDraftIds = new Set(asArray(queue).map((item) => item.draft_message_id).filter(Boolean));
  const standalonePendingDrafts = asArray(messages).filter((message) => !message.parent_message_id
    && !queueDraftIds.has(message.id)
    && message.direction !== 'inbound'
    && ['scheduled', 'draft'].includes(message.status));
  const stats = {
    queued: items.filter((item) => ['queued', 'researching', 'drafting', 'needs_revision'].includes(item.status)).length,
    researched: items.filter((item) => ['researched', 'qualified', 'drafting', 'draft_ready', 'approved'].includes(item.status)).length,
    drafts: items.filter((item) => item.status === 'draft_ready').length,
    pendingApprovals: asArray(messages).filter((message) => ['draft', 'scheduled'].includes(message.status)).length,
    approvedForSending: asArray(messages).filter((message) => message.status === 'approved' && message.direction === 'outbound').length,
    interested: asArray(replies).filter((reply) => ['interested', 'requested_information', 'requested_walkthrough'].includes(reply.classification)).length,
    replies: asArray(replies).length,
    failed: items.filter((item) => item.status === 'failed').length,
    followUps: followUps.length,
    stuckSending: asArray(messages).filter((message) => message.status === 'sending' && message.provider_attempted_at && Date.now() - new Date(message.provider_attempted_at).getTime() > 15 * 60 * 1000).length,
    sentToday: asArray(messages).filter((message) => message.provider_accepted_at && new Date(message.provider_accepted_at).toDateString() === today).length,
    sendingLimit: campaign?.daily_send_limit || 10,
  };
  const activity = asArray(activities)
    .filter((item) => item.activity_type?.startsWith('autopilot') || ['reply_received', 'follow_up_scheduled'].includes(item.activity_type))
    .map((item) => ({ ...item, lead: leadById.get(item.lead_id) || null }));
  const connectedMailboxes = asArray(mailboxes).filter((item) => item.status === 'connected');
  const primaryMailbox = asArray(mailboxes).find((item) => item.is_primary) || null;
  const mailbox = primaryMailbox || (connectedMailboxes.length === 1 ? connectedMailboxes[0] : null);
  return {
    campaign,
    mailbox,
    mailboxes: asArray(mailboxes),
    queue: items,
    unqueuedLeads: asArray(leads).filter((lead) => !queuedLeadIds.has(lead.id)),
    drafts: [
      ...items.filter((item) => item.draft).map((item) => ({ queueItem: item, draft: item.draft, lead: item.lead })),
      ...followUps.map((message) => ({ queueItem: null, draft: message, lead: leadById.get(message.lead_id) || null })),
      ...standalonePendingDrafts.map((message) => ({ queueItem: null, draft: message, lead: leadById.get(message.lead_id) || null })),
    ],
    replies: asArray(replies).map((reply) => ({ ...reply, lead: leadById.get(reply.lead_id) || null })),
    followUps,
    activity,
    stats,
  };
}

export async function saveAutopilotCampaignSettings({ client, accountId, config = {} }) {
  const updates = campaignConfigUpdates(config);
  const { data: existing, error: lookupError } = await client
    .from('lead_campaigns')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', CAMPAIGN_NAME)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) {
    const { data, error } = await client
      .from('lead_campaigns')
      .update(updates)
      .eq('account_id', accountId)
      .eq('id', existing.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await client
    .from('lead_campaigns')
    .insert({
      account_id: accountId,
      name: CAMPAIGN_NAME,
      description: 'Controlled draft generation for manually selected MCS prospects. No autonomous sending.',
      status: 'draft',
      autopilot_enabled: false,
      ...updates,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function setCampaignPaused({ client, accountId, paused }) {
  const { data: existing, error: lookupError } = await client
    .from('lead_campaigns')
    .select('*')
    .eq('account_id', accountId)
    .eq('name', CAMPAIGN_NAME)
    .single();
  if (lookupError) throw lookupError;
  if (!paused && existing.status === 'cancelled') {
    throw new Error('A cancelled campaign cannot be resumed. Assign leads again only when you intentionally want to start a new controlled campaign run.');
  }
  const { data: campaign, error } = await client
    .from('lead_campaigns')
    .update({ status: paused ? 'paused' : 'active', autopilot_enabled: !paused, updated_at: now() })
    .eq('account_id', accountId)
    .eq('id', existing.id)
    .select()
    .single();
  if (error) throw error;
  const statuses = paused ? ['queued', 'needs_revision'] : ['paused'];
  const nextStatus = paused ? 'paused' : 'queued';
  const { error: queueError } = await client
    .from('autopilot_queue_items')
    .update({ status: nextStatus, stage: nextStatus, updated_at: now() })
    .eq('account_id', accountId)
    .eq('campaign_id', campaign.id)
    .in('status', statuses);
  if (queueError) throw queueError;
  return campaign;
}

export async function cancelAutopilotCampaign({ client, accountId }) {
  const { data: campaign, error } = await client
    .from('lead_campaigns')
    .update({ status: 'cancelled', autopilot_enabled: false, updated_at: now() })
    .eq('account_id', accountId)
    .eq('name', CAMPAIGN_NAME)
    .select()
    .single();
  if (error) throw error;

  const { error: queueError } = await client
    .from('autopilot_queue_items')
    .update({ status: 'skipped', stage: 'cancelled', last_error: 'Campaign cancelled by the owner.', updated_at: now() })
    .eq('account_id', accountId)
    .eq('campaign_id', campaign.id)
    .in('status', ['queued', 'researching', 'qualified', 'drafting', 'draft_ready', 'needs_revision', 'paused']);
  if (queueError) throw queueError;

  const { error: messageError } = await client
    .from('lead_messages')
    .update({
      status: 'cancelled',
      approved_at: null,
      approved_by: null,
      approval_fingerprint: null,
      scheduled_for: null,
      error: 'Campaign cancelled before sending.',
      updated_at: now(),
    })
    .eq('account_id', accountId)
    .eq('campaign_id', campaign.id)
    .eq('direction', 'outbound')
    .in('status', ['draft', 'scheduled', 'approved']);
  if (messageError) throw messageError;
  return campaign;
}

export async function reviewAutopilotDraft({ client, accountId, queueItemId, action, userId }) {
  const { data: item, error } = await client
    .from('autopilot_queue_items')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', queueItemId)
    .single();
  if (error) throw error;
  if (!item.draft_message_id) throw new Error('This queue item does not have a draft.');
  if (action === 'approve' && item.status !== 'draft_ready') throw new Error('Only drafts awaiting approval can be approved.');
  if (action === 'request_revision' && !['draft_ready', 'approved'].includes(item.status)) {
    throw new Error('Only a pending or approved draft can be sent back for revision.');
  }
  if (action === 'approve') {
    const { error: messageError } = await client
      .from('lead_messages')
      .update({ status: 'approved', approved_at: now(), approved_by: userId, updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', item.draft_message_id)
      .eq('status', 'draft')
      .select('id')
      .single();
    if (messageError) throw messageError;
    const { error: queueError } = await client
      .from('autopilot_queue_items')
      .update({ status: 'approved', stage: 'approved', updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', item.id);
    if (queueError) throw queueError;
  } else if (action === 'request_revision') {
    const { error: messageError } = await client
      .from('lead_messages')
      .update({ status: 'draft', approved_at: null, approved_by: null, updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', item.draft_message_id)
      .in('status', ['draft', 'approved']);
    if (messageError) throw messageError;
    const { error: queueError } = await client
      .from('autopilot_queue_items')
      .update({ status: 'needs_revision', stage: 'draft', updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', item.id);
    if (queueError) throw queueError;
  } else if (action === 'cancel') {
    const { error: messageError } = await client
      .from('lead_messages')
      .update({ status: 'cancelled', approved_at: null, approved_by: null, approval_fingerprint: null, scheduled_for: null, error: 'Cancelled by the owner before sending.', updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', item.draft_message_id)
      .in('status', ['draft', 'scheduled', 'approved']);
    if (messageError) throw messageError;
    const { error: queueError } = await client
      .from('autopilot_queue_items')
      .update({ status: 'skipped', stage: 'cancelled', updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', item.id);
    if (queueError) throw queueError;
  } else {
    throw new Error('Unsupported review action.');
  }
  await recordActivity(client, {
    accountId,
    leadId: item.lead_id,
    type: action === 'approve' ? 'autopilot_draft_approved' : action === 'cancel' ? 'autopilot_draft_cancelled' : 'autopilot_revision_requested',
    description: action === 'approve' ? 'Draft approved for a later controlled send.' : action === 'cancel' ? 'Draft cancelled before sending.' : 'Draft sent back for revision.',
    metadata: { queue_item_id: item.id, draft_message_id: item.draft_message_id },
  });
  return item;
}


export async function reviewStandaloneMessage({ client, accountId, messageId, action, userId }) {
  const { data: message, error } = await client
    .from('lead_messages')
    .select('*')
    .eq('account_id', accountId)
    .eq('id', messageId)
    .single();
  if (error) throw error;
  if (message.direction !== 'outbound' || !['pending', 'manual'].includes(message.provider || 'pending') || message.sent_at) {
    throw new Error('Only an unsent outbound draft can be reviewed here.');
  }

  const { data: linkedQueueItem, error: queueLookupError } = await client
    .from('autopilot_queue_items')
    .select('id')
    .eq('account_id', accountId)
    .eq('draft_message_id', messageId)
    .maybeSingle();
  if (queueLookupError) throw queueLookupError;
  if (linkedQueueItem) throw new Error('This draft belongs to an Autopilot queue item and must be reviewed through that queue item.');

  if (action === 'approve') {
    if (!['draft', 'scheduled'].includes(message.status)) throw new Error('Only drafts awaiting approval can be approved.');
    const { error: updateError } = await client
      .from('lead_messages')
      .update({ status: 'approved', approved_at: now(), approved_by: userId, updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', messageId)
      .in('status', ['draft', 'scheduled'])
      .select('id')
      .single();
    if (updateError) throw updateError;
  } else if (action === 'request_revision') {
    if (message.status !== 'approved') throw new Error('Only an approved message can be sent back for revision.');
    const { error: updateError } = await client
      .from('lead_messages')
      .update({ status: 'draft', approved_at: null, approved_by: null, updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', messageId)
      .eq('status', 'approved')
      .select('id')
      .single();
    if (updateError) throw updateError;
  } else if (action === 'cancel') {
    if (!['draft', 'scheduled', 'approved'].includes(message.status)) throw new Error('Only an unsent pending message can be cancelled.');
    const { error: updateError } = await client
      .from('lead_messages')
      .update({ status: 'cancelled', approved_at: null, approved_by: null, approval_fingerprint: null, scheduled_for: null, error: 'Cancelled by the owner before sending.', updated_at: now() })
      .eq('account_id', accountId)
      .eq('id', messageId)
      .in('status', ['draft', 'scheduled', 'approved'])
      .select('id')
      .single();
    if (updateError) throw updateError;
  } else {
    throw new Error('Unsupported review action.');
  }

  await recordActivity(client, {
    accountId,
    leadId: message.lead_id,
    type: action === 'approve' ? 'outreach_message_approved' : action === 'cancel' ? 'outreach_message_cancelled' : 'outreach_revision_requested',
    description: action === 'approve' ? 'Message approved for a later controlled send.' : action === 'cancel' ? 'Message cancelled before sending.' : 'Message sent back for revision.',
    metadata: { message_id: messageId },
  });
  return message;
}

export { CAMPAIGN_NAME, DEFAULT_INDUSTRIES, DEFAULT_FOLLOW_UP_INTERVALS, INITIAL_MESSAGE_TYPES, normalizeLead };
