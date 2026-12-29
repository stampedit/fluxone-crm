import { beforeAll, describe, expect, it } from 'vitest';
import { admin, createAccount, createUser } from '../helpers/supabase.mjs';

let accountA, accountB, adminA, adminB, leadA, leadB, templateB;

const pdf = Buffer.from('%PDF-1.4 test attachment').toString('base64');

beforeAll(async () => {
  accountA = await createAccount('Messaging Security A');
  accountB = await createAccount('Messaging Security B');
  adminA = await createUser({ accountId: accountA.id, role: 'admin' });
  adminB = await createUser({ accountId: accountB.id, role: 'admin' });

  const insertedLeads = await admin().from('leads').insert([
    { business_name: 'A Lead', account_id: accountA.id },
    { business_name: 'B Lead', account_id: accountB.id },
  ]).select();
  if (insertedLeads.error) throw insertedLeads.error;
  [leadA, leadB] = insertedLeads.data;

  const template = await admin().from('email_templates')
    .insert({ account_id: accountB.id, name: 'B Template', subject: 'B', body: 'Body' })
    .select().single();
  if (template.error) throw template.error;
  templateB = template.data;
});

describe('mailbox credential protection', () => {
  it('does not expose token ciphertext or allow browser writes', async () => {
    const connection = await admin().from('mailbox_connections').insert({
      account_id: accountA.id,
      provider: 'microsoft',
      email: 'owner@example.test',
      tenant_id: 'tenant-1',
      access_token_encrypted: 'v1.test-access-ciphertext',
      refresh_token_encrypted: 'v1.test-refresh-ciphertext',
      connected_by: adminA.id,
      scopes: ['User.Read', 'Mail.Send', 'offline_access'],
    }).select().single();
    expect(connection.error).toBeNull();

    const ciphertext = await adminA.client
      .from('mailbox_connections')
      .select('access_token_encrypted,refresh_token_encrypted')
      .eq('id', connection.data.id);
    expect(ciphertext.error).not.toBeNull();

    const safe = await adminA.client
      .from('mailbox_connection_status')
      .select('id,email,status,scopes')
      .eq('id', connection.data.id)
      .single();
    expect(safe.error).toBeNull();
    expect(safe.data).toMatchObject({ email: 'owner@example.test', status: 'connected' });
    expect(safe.data).not.toHaveProperty('access_token_encrypted');
    expect(safe.data).not.toHaveProperty('refresh_token_encrypted');

    const update = await adminA.client.from('mailbox_connections').update({ status: 'disconnected' }).eq('id', connection.data.id);
    expect(update.error).not.toBeNull();
    const remove = await adminA.client.from('mailbox_connections').delete().eq('id', connection.data.id);
    expect(remove.error).not.toBeNull();

    const serviceRead = await admin().from('mailbox_connections')
      .select('access_token_encrypted,refresh_token_encrypted')
      .eq('id', connection.data.id).single();
    expect(serviceRead.error).toBeNull();
    expect(serviceRead.data.access_token_encrypted).toBe('v1.test-access-ciphertext');
  });
});

describe('transactional messages and attachments', () => {
  it('creates an approved message and attachment atomically', async () => {
    const result = await adminA.client.rpc('create_message_with_attachments', {
      p_message: {
        account_id: accountA.id,
        lead_id: leadA.id,
        subject: 'MCS intro',
        body: 'Hello',
        status: 'approved',
        recipient_email: 'lead@example.test',
        sender_email: adminA.email,
      },
      p_attachments: [{
        filename: 'capability.pdf',
        content_type: 'application/pdf',
        size_bytes: Buffer.from(pdf, 'base64').length,
        content_base64: pdf,
      }],
    });
    expect(result.error).toBeNull();
    expect(result.data.status).toBe('approved');
    expect(result.data.attachments_metadata[0]).toMatchObject({ filename: 'capability.pdf' });

    const attachment = await adminA.client.from('message_attachments')
      .select('filename,size_bytes').eq('message_id', result.data.id).single();
    expect(attachment.error).toBeNull();
    expect(attachment.data.filename).toBe('capability.pdf');
  });

  it('rolls back the message if attachment persistence fails', async () => {
    const before = await admin().from('lead_messages').select('id', { count: 'exact', head: true });
    const result = await adminA.client.rpc('create_message_with_attachments', {
      p_message: {
        account_id: accountA.id,
        lead_id: leadA.id,
        subject: 'Should rollback',
        body: 'Hello',
        status: 'approved',
      },
      p_attachments: [{
        filename: 'too-large.pdf',
        content_type: 'application/pdf',
        size_bytes: 2097153,
        content_base64: pdf,
      }],
    });
    expect(result.error).not.toBeNull();
    const after = await admin().from('lead_messages').select('id', { count: 'exact', head: true });
    expect(after.count).toBe(before.count);
  });

  it('rejects cross-account message and attachment references', async () => {
    const message = await admin().from('lead_messages').insert({
      account_id: accountB.id,
      lead_id: leadB.id,
      subject: 'B message',
      body: 'B',
      status: 'approved',
      approved_by: adminB.id,
    }).select().single();
    expect(message.error).toBeNull();

    const badLead = await adminA.client.from('lead_messages').insert({
      account_id: accountA.id,
      lead_id: leadB.id,
      subject: 'Wrong lead',
      body: 'Bad',
      status: 'draft',
    });
    expect(badLead.error).not.toBeNull();

    const badAttachment = await adminA.client.from('message_attachments').insert({
      account_id: accountA.id,
      message_id: message.data.id,
      filename: 'wrong.pdf',
      content_type: 'application/pdf',
      size_bytes: 10,
      content_base64: pdf,
    });
    expect(badAttachment.error).not.toBeNull();
  });
});

describe('same-account foreign keys', () => {
  it('rejects a campaign template from another account', async () => {
    const result = await adminA.client.from('lead_campaigns').insert({
      account_id: accountA.id,
      name: 'A campaign',
      template_id: templateB.id,
    });
    expect(result.error).not.toBeNull();
  });

  it('rejects activities, groups and jobs that reference another account', async () => {
    const groupB = await admin().from('lead_groups').insert({ account_id: accountB.id, name: 'B group' }).select().single();
    expect(groupB.error).toBeNull();
    const groupUpdate = await adminA.client.from('leads').update({ group_id: groupB.data.id }).eq('id', leadA.id);
    expect(groupUpdate.error).not.toBeNull();

    const activity = await adminA.client.from('lead_activities').insert({
      account_id: accountA.id,
      lead_id: leadB.id,
      activity_type: 'note',
    });
    expect(activity.error).not.toBeNull();

    const employeeB = await admin().from('users').insert({
      id: adminB.id,
      email: adminB.email,
      name: 'B Admin',
      account_id: accountB.id,
      role: 'admin',
    }).select().single();
    expect(employeeB.error).toBeNull();
    const job = await adminA.client.from('jobs').insert({
      account_id: accountA.id,
      client_name: 'A client',
      date: '2026-12-20',
      time: '09:00',
      employee_id: adminB.id,
    });
    expect(job.error).not.toBeNull();
  });
});
