import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { admin, createAccount, createUser } from '../helpers/supabase.mjs';
import { prepareDueFollowUps } from '@/lib/server/followUps';
import { prepareControlledTestMessage } from '@/lib/server/controlledTestMessage';
import { processApprovedMessages } from '@/lib/server/outreachSend';

let accountA, accountB, userA, userB, leadA, campaignA;

const insertLead = async (accountId, email) => {
  const { data, error } = await admin().from('leads').insert({
    account_id: accountId,
    business_name: `Test business ${email}`,
    email,
    city: 'Sioux Falls',
    state: 'SD',
    category: 'property management',
  }).select().single();
  if (error) throw error;
  return data;
};

const insertCampaign = async (accountId, updates = {}) => {
  const { data, error } = await admin().from('lead_campaigns').insert({
    account_id: accountId,
    name: `Controlled outreach ${randomUUID()}`,
    status: 'active',
    autopilot_enabled: true,
    daily_send_limit: 10,
    ...updates,
  }).select().single();
  if (error) throw error;
  return data;
};

const insertMessage = async (overrides) => {
  const { data, error } = await admin().from('lead_messages').insert({
    account_id: accountA.id,
    lead_id: leadA.id,
    campaign_id: campaignA.id,
    subject: 'Cleaning services',
    body: 'Controlled test body',
    recipient_email: 'recipient@controlled.test',
    sender_email: 'contact@minorcleaningservices.com',
    status: 'draft',
    provider: 'manual',
    direction: 'outbound',
    ...overrides,
  }).select().single();
  if (error) throw error;
  return data;
};

const approve = async (id) => {
  const { data, error } = await admin().from('lead_messages')
    .update({ status: 'approved', approved_at: new Date().toISOString(), approved_by: userA.id })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
};

const claimRpc = async (messageId) => {
  const { data, error } = await admin().rpc('claim_outreach_message', {
    p_account_id: accountA.id,
    p_message_id: messageId,
    p_attempt_id: randomUUID(),
    p_user_id: userA.id,
    p_provider: 'microsoft',
  });
  if (error) throw error;
  return data;
};

beforeAll(async () => {
  accountA = await createAccount('Phase D A');
  accountB = await createAccount('Phase D B');
  userA = await createUser({ accountId: accountA.id, role: 'admin' });
  userB = await createUser({ accountId: accountB.id, role: 'admin' });
  leadA = await insertLead(accountA.id, 'recipient@controlled.test');
  campaignA = await insertCampaign(accountA.id);
});

describe('Phase D approval integrity and controlled send eligibility', () => {
  it('invalidates approval when material message fields change', async () => {
    const draft = await insertMessage({});
    const approved = await approve(draft.id);
    expect(approved.approval_fingerprint).toBeTruthy();

    const { data: edited, error } = await admin().from('lead_messages')
      .update({ subject: 'Materially changed subject' })
      .eq('id', draft.id)
      .select()
      .single();
    expect(error).toBeNull();
    expect(edited.status).toBe('draft');
    expect(edited.approved_at).toBeNull();
    expect(edited.approved_by).toBeNull();
    expect(edited.error).toContain('invalidated');
  });

  it('invalidates approval when attachments change', async () => {
    const draft = await insertMessage({});
    await approve(draft.id);
    const { error } = await admin().from('message_attachments').insert({
      account_id: accountA.id,
      message_id: draft.id,
      filename: 'capability.pdf',
      content_type: 'application/pdf',
      size_bytes: 9,
      content_base64: Buffer.from('%PDF-test').toString('base64'),
    });
    expect(error).toBeNull();
    const { data: message } = await admin().from('lead_messages').select('status,approved_by').eq('id', draft.id).single();
    expect(message.status).toBe('draft');
    expect(message.approved_by).toBeNull();
  });

  it('atomically claims one approved message for one worker only', async () => {
    const draft = await insertMessage({});
    await approve(draft.id);
    const [first, second] = await Promise.all([claimRpc(draft.id), claimRpc(draft.id)]);
    expect(Boolean(first?.id)).not.toBe(Boolean(second?.id));
    const claimed = first?.id ? first : second;
    expect(claimed.status).toBe('sending');
    expect(claimed.provider_attempted_at).toBeTruthy();
  });

  it('does not claim unapproved, uncertain, or already attempted messages', async () => {
    const draft = await insertMessage({});
    expect(await claimRpc(draft.id)).toBeNull();
    const uncertain = await insertMessage({
      status: 'delivery_uncertain',
      approved_at: new Date().toISOString(),
      approved_by: userA.id,
      provider_attempted_at: new Date().toISOString(),
    });
    expect(await claimRpc(uncertain.id)).toBeNull();
  });

  it('blocks recipients on the suppression list', async () => {
    const email = `suppressed-${randomUUID()}@controlled.test`;
    await admin().from('contact_suppressions').insert({ account_id: accountA.id, email, reason: 'opt_out', source: 'manual' });
    const draft = await insertMessage({ recipient_email: email });
    await approve(draft.id);
    expect(await claimRpc(draft.id)).toBeNull();
  });

  it('blocks sending while the campaign is paused', async () => {
    const paused = await insertCampaign(accountA.id, { status: 'paused', autopilot_enabled: false });
    const draft = await insertMessage({ campaign_id: paused.id });
    await approve(draft.id);
    expect(await claimRpc(draft.id)).toBeNull();
  });

  it('supports cancelled campaigns and blocks their approved messages from being claimed', async () => {
    const cancelled = await insertCampaign(accountA.id, { status: 'cancelled', autopilot_enabled: false });
    const draft = await insertMessage({ campaign_id: cancelled.id });
    await approve(draft.id);
    expect(await claimRpc(draft.id)).toBeNull();
  });

  it('processes only an explicitly selected approved message', async () => {
    const first = await insertMessage({ recipient_email: `first-${randomUUID()}@controlled.test` });
    const second = await insertMessage({ recipient_email: `second-${randomUUID()}@controlled.test` });
    await approve(first.id);
    await approve(second.id);
    const result = await processApprovedMessages({ accountId: accountA.id, userId: userA.id, limit: 10, messageId: second.id });
    expect(result.processed).toBe(1);
    expect(result.results[0].id).toBe(second.id);
  });

  it('does not pick up approved follow-ups before their scheduled time', async () => {
    const draft = await insertMessage({ follow_up_number: 1 });
    await approve(draft.id);
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const { error } = await admin().from('lead_messages')
      .update({ scheduled_for: future })
      .eq('id', draft.id);
    expect(error).toBeNull();
    const result = await processApprovedMessages({ accountId: accountA.id, userId: userA.id, limit: 10 });
    expect(result.results.some((item) => item.id === draft.id)).toBe(false);
  });

  it('enforces the campaign daily sending limit', async () => {
    const limited = await insertCampaign(accountA.id, { daily_send_limit: 1 });
    await insertMessage({
      campaign_id: limited.id,
      recipient_email: 'already-sent@controlled.test',
      status: 'provider_accepted',
      provider_attempted_at: new Date().toISOString(),
      provider_accepted_at: new Date().toISOString(),
      sent_at: new Date().toISOString(),
    });
    const draft = await insertMessage({ campaign_id: limited.id });
    await approve(draft.id);
    expect(await claimRpc(draft.id)).toBeNull();
  });

  it('counts concurrent provider attempts against the campaign daily limit', async () => {
    const limited = await insertCampaign(accountA.id, { daily_send_limit: 1 });
    const first = await insertMessage({ campaign_id: limited.id, recipient_email: `first-${randomUUID()}@controlled.test` });
    const second = await insertMessage({ campaign_id: limited.id, recipient_email: `second-${randomUUID()}@controlled.test` });
    await approve(first.id);
    await approve(second.id);
    const claims = await Promise.all([claimRpc(first.id), claimRpc(second.id)]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('rejects cross-account campaign and parent references', async () => {
    const campaignB = await insertCampaign(accountB.id);
    const badCampaign = await admin().from('lead_messages').insert({
      account_id: accountA.id,
      lead_id: leadA.id,
      campaign_id: campaignB.id,
      subject: 'x',
      body: 'x',
      status: 'draft',
    });
    expect(badCampaign.error).not.toBeNull();

    const originalB = await admin().from('lead_messages').insert({
      account_id: accountB.id,
      subject: 'B',
      body: 'B',
      status: 'provider_accepted',
    }).select().single();
    const badParent = await admin().from('lead_messages').insert({
      account_id: accountA.id,
      lead_id: leadA.id,
      parent_message_id: originalB.data.id,
      subject: 'x',
      body: 'x',
      status: 'draft',
    });
    expect(badParent.error).not.toBeNull();
  });

  it('keeps suppressions isolated by account through RLS', async () => {
    const { error } = await admin().from('contact_suppressions').insert({
      account_id: accountB.id,
      email: `b-${randomUUID()}@controlled.test`,
      reason: 'manual',
      source: 'manual',
    });
    expect(error).toBeNull();
    const visibleA = await userA.client.from('contact_suppressions').select('account_id').eq('account_id', accountB.id);
    expect(visibleA.error).toBeNull();
    expect(visibleA.data).toHaveLength(0);
    const visibleB = await userB.client.from('contact_suppressions').select('account_id').eq('account_id', accountB.id);
    expect(visibleB.error).toBeNull();
    expect(visibleB.data.length).toBeGreaterThan(0);
  });
});

describe('Phase D replies and controlled follow-ups', () => {
  it('rejects cross-account reply correlation', async () => {
    const originalB = await admin().from('lead_messages').insert({
      account_id: accountB.id,
      subject: 'B',
      body: 'B',
      status: 'provider_accepted',
    }).select().single();
    const result = await admin().from('outreach_replies').insert({
      account_id: accountA.id,
      lead_id: leadA.id,
      original_message_id: originalB.data.id,
      provider_message_id: `reply-${randomUUID()}`,
      sender_email: 'recipient@controlled.test',
      received_at: new Date().toISOString(),
    });
    expect(result.error).not.toBeNull();
  });

  it('prepares a first follow-up as a scheduled approval reminder', async () => {
    const lead = await insertLead(accountA.id, `followup-${randomUUID()}@controlled.test`);
    const campaign = await insertCampaign(accountA.id, { follow_up_intervals_business_days: [3, 7], max_follow_ups: 2 });
    const sentAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const original = await insertMessage({
      lead_id: lead.id,
      campaign_id: campaign.id,
      recipient_email: lead.email,
      status: 'provider_accepted',
      approved_at: sentAt,
      approved_by: userA.id,
      provider_attempted_at: sentAt,
      provider_accepted_at: sentAt,
      sent_at: sentAt,
    });
    const result = await prepareDueFollowUps({ accountId: accountA.id, userId: userA.id, limit: 25 });
    const prepared = result.results.find((item) => item.originalMessageId === original.id);
    expect(prepared).toBeTruthy();
    expect(prepared.followUpNumber).toBe(1);
    const { data: followUp } = await admin().from('lead_messages').select('*').eq('id', prepared.id).single();
    expect(followUp.status).toBe('scheduled');
    expect(followUp.requires_approval).toBe(true);
    expect(followUp.parent_message_id).toBe(original.id);
  });

  it('prepares exactly one allowlisted controlled test draft with a persisted PDF', async () => {
    const recipient = `owner-${randomUUID()}@controlled.test`;
    process.env.OUTREACH_APPROVED_TEST_RECIPIENTS = recipient;
    try {
      const mailbox = await admin().from('mailbox_connections').insert({
        account_id: accountA.id,
        provider: 'microsoft',
        email: 'sender@controlled.test',
        tenant_id: 'controlled-test-tenant',
        status: 'connected',
        access_token_encrypted: 'v1.test-access-ciphertext',
        refresh_token_encrypted: 'v1.test-refresh-ciphertext',
      }).select().single();
      expect(mailbox.error).toBeNull();

      const prepared = await prepareControlledTestMessage({ accountId: accountA.id, userId: userA.id, recipientEmail: recipient });
      expect(prepared.alreadyExists).toBe(false);
      expect(prepared.message.status).toBe('draft');
      expect(prepared.message.recipient_email).toBe(recipient);
      expect(prepared.message.sender_email).toBe('sender@controlled.test');

      const attachment = await admin().from('message_attachments')
        .select('filename,content_type,size_bytes,content_base64')
        .eq('message_id', prepared.message.id)
        .single();
      expect(attachment.error).toBeNull();
      expect(attachment.data.filename).toBe('fluxone-controlled-test.pdf');
      expect(Buffer.from(attachment.data.content_base64, 'base64').subarray(0, 5).toString('ascii')).toBe('%PDF-');

      const duplicate = await prepareControlledTestMessage({ accountId: accountA.id, userId: userA.id, recipientEmail: recipient });
      expect(duplicate.alreadyExists).toBe(true);
      expect(duplicate.message.id).toBe(prepared.message.id);
    } finally {
      delete process.env.OUTREACH_APPROVED_TEST_RECIPIENTS;
    }
  });

  it('refuses to prepare a controlled test for a non-allowlisted recipient', async () => {
    process.env.OUTREACH_APPROVED_TEST_RECIPIENTS = `owner-${randomUUID()}@controlled.test`;
    try {
      await expect(prepareControlledTestMessage({
        accountId: accountA.id,
        userId: userA.id,
        recipientEmail: `not-allowed-${randomUUID()}@controlled.test`,
      })).rejects.toMatchObject({ code: 'recipient_not_allowlisted' });
    } finally {
      delete process.env.OUTREACH_APPROVED_TEST_RECIPIENTS;
    }
  });

  it('does not prepare a follow-up when a relevant reply exists', async () => {
    const lead = await insertLead(accountA.id, `replied-${randomUUID()}@controlled.test`);
    const campaign = await insertCampaign(accountA.id, { follow_up_intervals_business_days: [1, 7], max_follow_ups: 2 });
    const sentAt = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString();
    const original = await insertMessage({
      lead_id: lead.id,
      campaign_id: campaign.id,
      recipient_email: lead.email,
      status: 'provider_accepted',
      approved_at: sentAt,
      approved_by: userA.id,
      provider_attempted_at: sentAt,
      provider_accepted_at: sentAt,
      sent_at: sentAt,
    });
    await admin().from('outreach_replies').insert({
      account_id: accountA.id,
      lead_id: lead.id,
      campaign_id: campaign.id,
      original_message_id: original.id,
      provider_message_id: `reply-${randomUUID()}`,
      sender_email: lead.email,
      received_at: new Date().toISOString(),
      classification: 'interested',
    });
    const result = await prepareDueFollowUps({ accountId: accountA.id, userId: userA.id, limit: 25 });
    expect(result.results.some((item) => item.originalMessageId === original.id)).toBe(false);
  });
});
