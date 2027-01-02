import { beforeAll, describe, expect, it } from 'vitest';
import { admin, createAccount, createUser } from '../helpers/supabase.mjs';
import { GET as stateGET } from '@/app/api/autopilot/state/route';
import { POST as queuePOST } from '@/app/api/autopilot/queue/route';
import { POST as processPOST } from '@/app/api/autopilot/process/route';
import { POST as controlPOST } from '@/app/api/autopilot/control/route';
import { POST as approvalsPOST } from '@/app/api/autopilot/approvals/route';

let accountA, accountB, adminA, leadA, leadB;

const req = (path, { token, method = 'GET', body } = {}) =>
  new Request(`http://localhost${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

beforeAll(async () => {
  accountA = await createAccount('Autopilot A');
  accountB = await createAccount('Autopilot B');
  adminA = await createUser({ accountId: accountA.id, role: 'admin' });
  await createUser({ accountId: accountB.id, role: 'admin' });
  const inserted = await admin().from('leads').insert([
    {
      account_id: accountA.id,
      business_name: 'Sioux Falls Property Management',
      category: 'property management',
      city: 'Sioux Falls',
      state: 'SD',
      email: 'manager@example.test',
    },
    {
      account_id: accountB.id,
      business_name: 'Other Account Lead',
      category: 'property management',
      email: 'other@example.test',
    },
  ]).select();
  if (inserted.error) throw inserted.error;
  [leadA, leadB] = inserted.data;
  const mailbox = await admin().from('mailbox_connections').insert({
    account_id: accountA.id,
    provider: 'gmail',
    email: 'owner@example.test',
    display_name: 'Autopilot Owner',
    tenant_id: 'google',
    access_token_encrypted: 'integration-test-access-token',
    refresh_token_encrypted: 'integration-test-refresh-token',
    status: 'connected',
    is_primary: true,
  });
  if (mailbox.error) throw mailbox.error;
});

describe('Autopilot campaign and durable queue', () => {
  it('assigns selected leads once and prevents duplicates', async () => {
    const first = await queuePOST(req('/api/autopilot/queue', {
      token: adminA.token,
      method: 'POST',
      body: {
        leadIds: [leadA.id],
        campaign: { serviceArea: 'Sioux Falls, SD', targetIndustries: ['property_management'], dailySendLimit: 10 },
      },
    }));
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.inserted).toBe(1);
    expect(firstBody.campaign.status).toBe('active');
    expect(firstBody.campaign.autopilot_enabled).toBe(true);

    const second = await queuePOST(req('/api/autopilot/queue', {
      token: adminA.token,
      method: 'POST',
      body: { leadIds: [leadA.id] },
    }));
    expect(second.status).toBe(200);
    expect((await second.json()).inserted).toBe(0);
  });

  it('processes a queued lead into a durable draft without sending', async () => {
    const processed = await processPOST(req('/api/autopilot/process', {
      token: adminA.token,
      method: 'POST',
      body: { limit: 1 },
    }));
    expect(processed.status).toBe(200);
    const body = await processed.json();
    expect(body.processed).toBe(1);
    expect(body.results[0].status).toBe('draft_ready');

    const queue = await admin().from('autopilot_queue_items').select('*').eq('account_id', accountA.id).eq('lead_id', leadA.id).single();
    expect(queue.error).toBeNull();
    expect(queue.data.status).toBe('draft_ready');
    expect(queue.data.qualification.qualified).toBe(true);
    expect(queue.data.contacts.some((contact) => contact.email === 'manager@example.test')).toBe(true);
    expect(queue.data.draft_message_id).toBe(body.results[0].draft.id);

    const draft = await admin().from('lead_messages').select('*').eq('id', body.results[0].draft.id).single();
    expect(draft.error).toBeNull();
    expect(draft.data.status).toBe('draft');
    expect(draft.data.provider).toBe('manual');
    expect(draft.data.recipient_email).toBe('manager@example.test');
    expect(draft.data.sent_at).toBeNull();
  });

  it('requires human approval before an approved send candidate exists', async () => {
    const state = await stateGET(req('/api/autopilot/state', { token: adminA.token }));
    expect(state.status).toBe(200);
    const stateBody = await state.json();
    const item = stateBody.queue.find((entry) => entry.lead_id === leadA.id);
    expect(item.status).toBe('draft_ready');

    const approved = await approvalsPOST(req('/api/autopilot/approvals', {
      token: adminA.token,
      method: 'POST',
      body: { queueItemId: item.id, action: 'approve' },
    }));
    expect(approved.status).toBe(200);

    const message = await admin().from('lead_messages').select('status,approved_by,sent_at').eq('id', item.draft_message_id).single();
    expect(message.error).toBeNull();
    expect(message.data.status).toBe('approved');
    expect(message.data.approved_by).toBe(adminA.id);
    expect(message.data.sent_at).toBeNull();
  });

  it('approves a standalone follow-up draft only through the server approval route', async () => {
    const draft = await admin().from('lead_messages').insert({
      account_id: accountA.id,
      lead_id: leadA.id,
      subject: 'Follow-up draft',
      body: 'A controlled follow-up draft.',
      recipient_email: 'manager@example.test',
      direction: 'outbound',
      provider: 'manual',
      status: 'draft',
    }).select().single();
    expect(draft.error).toBeNull();

    const approved = await approvalsPOST(req('/api/autopilot/approvals', {
      token: adminA.token,
      method: 'POST',
      body: { messageId: draft.data.id, action: 'approve' },
    }));
    expect(approved.status).toBe(200);

    const message = await admin().from('lead_messages').select('status,approved_by,sent_at').eq('id', draft.data.id).single();
    expect(message.error).toBeNull();
    expect(message.data.status).toBe('approved');
    expect(message.data.approved_by).toBe(adminA.id);
    expect(message.data.sent_at).toBeNull();
  });

  it('pauses and resumes queued processing without enabling sending', async () => {
    const paused = await controlPOST(req('/api/autopilot/control', { token: adminA.token, method: 'POST', body: { action: 'pause' } }));
    expect(paused.status).toBe(200);
    expect((await paused.json()).campaign.status).toBe('paused');
    const resumed = await controlPOST(req('/api/autopilot/control', { token: adminA.token, method: 'POST', body: { action: 'resume' } }));
    expect(resumed.status).toBe(200);
    expect((await resumed.json()).campaign.status).toBe('active');
  });

  it('rejects cross-account queue, campaign and draft references', async () => {
    const campaignB = await admin().from('lead_campaigns').insert({ account_id: accountB.id, name: 'B Campaign' }).select().single();
    expect(campaignB.error).toBeNull();
    const badCampaign = await adminA.client.from('autopilot_queue_items').insert({
      account_id: accountA.id,
      campaign_id: campaignB.data.id,
      lead_id: leadA.id,
    });
    expect(badCampaign.error).not.toBeNull();

    const badLead = await adminA.client.from('autopilot_queue_items').insert({
      account_id: accountA.id,
      lead_id: leadB.id,
    });
    expect(badLead.error).not.toBeNull();

    const messageB = await admin().from('lead_messages').insert({
      account_id: accountB.id,
      lead_id: leadB.id,
      subject: 'B',
      body: 'B',
      status: 'draft',
    }).select().single();
    expect(messageB.error).toBeNull();
    const item = await admin().from('autopilot_queue_items').select('id').eq('account_id', accountA.id).eq('lead_id', leadA.id).single();
    const badDraft = await adminA.client.from('autopilot_queue_items')
      .update({ draft_message_id: messageB.data.id })
      .eq('id', item.data.id);
    expect(badDraft.error).not.toBeNull();
  });
});
