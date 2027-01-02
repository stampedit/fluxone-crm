import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, anon, createAccount, createUser } from '../helpers/supabase.mjs';
import { GET as statusGET } from '@/app/api/integrations/status/route';

let account, owner, legacyAdmin, legacyEmployee, otherAdmin;

const req = (token) => new Request('http://localhost/api/integrations/status', { headers: { Authorization: `Bearer ${token}` } });

beforeAll(async () => {
  account = await createAccount('Membership Co');
  const other = await createAccount('Other Co');
  owner = await createUser({ accountId: account.id, role: 'admin' });
  otherAdmin = await createUser({ accountId: other.id, role: 'admin' });
  legacyAdmin = await createUser();
  legacyEmployee = await createUser();
  // Legacy profile rows as the old app (or an attacker, while RLS was off) left them.
  const { error } = await admin().from('users').insert([
    { id: legacyAdmin.id, name: 'Planted', email: legacyAdmin.email, account_id: account.id, role: 'admin' },
    { id: randomUUID(), name: 'Emp', email: legacyEmployee.email, account_id: account.id, role: 'employee' },
  ]);
  if (error) throw error;
  const { error: bErr } = await admin().rpc('backfill_legacy_memberships');
  if (bErr) throw bErr;
});

describe('legacy membership backfill', () => {
  it('creates pending memberships with review flags', async () => {
    const { data } = await admin().from('account_members').select('user_id, role, status, source, review_flags').eq('account_id', account.id);
    const planted = data.find((m) => m.user_id === legacyAdmin.id);
    expect(planted).toMatchObject({ role: 'admin', status: 'pending', source: 'legacy_users' });
    expect(planted.review_flags).toContain('admin_role_claimed');
    const emp = data.find((m) => m.user_id === legacyEmployee.id);
    expect(emp.status).toBe('pending');
    expect(emp.review_flags).toContain('matched_by_email_only');
  });

  it('pending memberships grant no data or API access', async () => {
    const { data } = await legacyAdmin.client.rpc('current_memberships');
    expect(data).toEqual([]);
    const pending = await legacyAdmin.client.rpc('pending_memberships');
    expect(pending.data).toEqual([{ account_id: account.id, account_name: 'Membership Co' }]);
    const leads = await legacyAdmin.client.from('leads').select('id');
    expect(leads.data).toEqual([]);
    const res = await statusGET(req(legacyAdmin.token));
    expect(res.status).toBe(403);
  });

  it('is idempotent', async () => {
    const { data } = await admin().rpc('backfill_legacy_memberships');
    expect(data).toBe(0);
  });
});

describe('owner review', () => {
  it('report, owner confirmation and backfill are not callable from the app', async () => {
    for (const [fn, args] of [
      ['membership_review_report', {}],
      ['confirm_account_owner', { p_account_id: account.id, p_email: legacyAdmin.email }],
      ['backfill_legacy_memberships', {}],
    ]) {
      const { error } = await legacyAdmin.client.rpc(fn, args);
      expect(error, fn).not.toBeNull();
      const anonCall = await anon().rpc(fn, args);
      expect(anonCall.error, fn).not.toBeNull();
    }
  });

  it('the review report lists pending legacy memberships', async () => {
    const { data, error } = await admin().rpc('membership_review_report');
    expect(error).toBeNull();
    const row = data.find((r) => r.email === legacyAdmin.email);
    expect(row).toMatchObject({ status: 'pending', source: 'legacy_users', account_name: 'Membership Co' });
  });

  it('pending users and other workspaces cannot approve', async () => {
    const self = await legacyAdmin.client.rpc('review_membership', { p_account_id: account.id, p_user_id: legacyAdmin.id, p_decision: 'approve' });
    expect(self.error).not.toBeNull();
    const foreign = await otherAdmin.client.rpc('review_membership', { p_account_id: account.id, p_user_id: legacyAdmin.id, p_decision: 'approve' });
    expect(foreign.error).not.toBeNull();
    const team = await otherAdmin.client.rpc('account_team', { p_account_id: account.id });
    expect(team.error).not.toBeNull();
  });

  it('an active admin sees the team and can approve with a chosen role or reject', async () => {
    const team = await owner.client.rpc('account_team', { p_account_id: account.id });
    expect(team.error).toBeNull();
    expect(team.data.map((m) => m.email)).toEqual(expect.arrayContaining([owner.email, legacyAdmin.email, legacyEmployee.email]));

    const approve = await owner.client.rpc('review_membership', { p_account_id: account.id, p_user_id: legacyEmployee.id, p_decision: 'approve', p_role: 'operator' });
    expect(approve.error).toBeNull();
    const now = await legacyEmployee.client.rpc('current_memberships');
    expect(now.data).toEqual([{ account_id: account.id, account_name: 'Membership Co', role: 'operator' }]);

    const reject = await owner.client.rpc('review_membership', { p_account_id: account.id, p_user_id: legacyAdmin.id, p_decision: 'reject' });
    expect(reject.error).toBeNull();
    const after = await legacyAdmin.client.rpc('current_memberships');
    expect(after.data).toEqual([]);
  });
});

describe('lockout protection', () => {
  it('the last active admin cannot be rejected, demoted or removed', async () => {
    const reject = await owner.client.rpc('review_membership', { p_account_id: account.id, p_user_id: owner.id, p_decision: 'reject' });
    expect(reject.error?.message).toMatch(/at least one active admin/);
    const demote = await admin().from('account_members').update({ role: 'employee' }).eq('account_id', account.id).eq('user_id', owner.id);
    expect(demote.error?.message).toMatch(/at least one active admin/);
    const del = await admin().from('account_members').delete().eq('account_id', account.id).eq('user_id', owner.id);
    expect(del.error?.message).toMatch(/at least one active admin/);
  });

  it('the database owner can always confirm the account owner', async () => {
    const solo = await createAccount('Locked Out Co');
    const ownerLogin = await createUser();
    const { error } = await admin().rpc('confirm_account_owner', { p_account_id: solo.id, p_email: ownerLogin.email.toUpperCase() });
    expect(error).toBeNull();
    const { data } = await ownerLogin.client.rpc('current_memberships');
    expect(data).toEqual([{ account_id: solo.id, account_name: 'Locked Out Co', role: 'admin' }]);
  });

  it('deleting a whole account is still possible', async () => {
    const gone = await createAccount('Deleted Co');
    await createUser({ accountId: gone.id, role: 'admin' });
    const { error } = await admin().from('accounts').delete().eq('id', gone.id);
    expect(error).toBeNull();
  });
});
