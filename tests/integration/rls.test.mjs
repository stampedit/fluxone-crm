import { describe, it, expect, beforeAll } from 'vitest';
import { admin, anon, createAccount, createUser } from '../helpers/supabase.mjs';

let accountA, accountB, adminA, operatorA, employeeA, adminB, outsider, leadA;

beforeAll(async () => {
  accountA = await createAccount('Account A');
  accountB = await createAccount('Account B');
  adminA = await createUser({ accountId: accountA.id, role: 'admin' });
  operatorA = await createUser({ accountId: accountA.id, role: 'operator' });
  employeeA = await createUser({ accountId: accountA.id, role: 'employee' });
  adminB = await createUser({ accountId: accountB.id, role: 'admin' });
  outsider = await createUser();
  const { data, error } = await adminA.client
    .from('leads').insert({ business_name: 'A Lead', account_id: accountA.id, status: 'new' }).select().single();
  if (error) throw error;
  leadA = data;
  const job = await admin().from('jobs').insert({ account_id: accountA.id, client_name: 'Job A', date: '2026-12-15', time: '09:00' });
  if (job.error) throw job.error;
});

describe('membership resolution', () => {
  it('returns only the caller’s memberships', async () => {
    const { data, error } = await operatorA.client.rpc('current_memberships');
    expect(error).toBeNull();
    expect(data).toEqual([{ account_id: accountA.id, account_name: 'Account A', role: 'operator' }]);
    const none = await outsider.client.rpc('current_memberships');
    expect(none.data).toEqual([]);
  });

  it('cannot be self-granted from the browser', async () => {
    const { error } = await outsider.client.from('account_members').insert({ account_id: accountA.id, user_id: outsider.id, role: 'admin' });
    expect(error).not.toBeNull();
    const promote = await employeeA.client.from('account_members').update({ role: 'admin' }).eq('user_id', employeeA.id).select();
    expect(promote.data ?? []).toEqual([]);
    const { data } = await admin().from('account_members').select('role').eq('user_id', employeeA.id).single();
    expect(data.role).toBe('employee');
  });

  it('does not let clients create accounts', async () => {
    const { error } = await outsider.client.from('accounts').insert({ name: 'Rogue' });
    expect(error).not.toBeNull();
  });
});

describe('tenant isolation', () => {
  it('blocks anonymous access entirely', async () => {
    const { data, error } = await anon().from('leads').select('*');
    expect(error || (data ?? []).length === 0).toBeTruthy();
    expect(data ?? []).toEqual([]);
  });

  it('hides other accounts’ leads', async () => {
    const { data } = await adminB.client.from('leads').select('id');
    expect(data.map((l) => l.id)).not.toContain(leadA.id);
    const outsiderView = await outsider.client.from('leads').select('id');
    expect(outsiderView.data).toEqual([]);
  });

  it('rejects writes into another account', async () => {
    const { error } = await adminB.client.from('leads').insert({ business_name: 'Injected', account_id: accountA.id });
    expect(error).not.toBeNull();
  });

  it('cannot update, move or delete another account’s rows', async () => {
    const upd = await adminB.client.from('leads').update({ business_name: 'Hacked' }).eq('id', leadA.id).select();
    expect(upd.data ?? []).toEqual([]);
    const move = await adminA.client.from('leads').update({ account_id: accountB.id }).eq('id', leadA.id).select();
    expect(move.error).not.toBeNull();
    const del = await adminB.client.from('leads').delete().eq('id', leadA.id).select();
    expect(del.data ?? []).toEqual([]);
    const { data } = await admin().from('leads').select('business_name, account_id').eq('id', leadA.id).single();
    expect(data).toEqual({ business_name: 'A Lead', account_id: accountA.id });
  });
});

describe('roles', () => {
  it('lets operators edit but not delete leads', async () => {
    const upd = await operatorA.client.from('leads').update({ status: 'meeting_booked', follow_up_date: '2026-12-15T10:00' }).eq('id', leadA.id).select();
    expect(upd.error).toBeNull();
    expect(upd.data[0].status).toBe('meeting_booked');
    const del = await operatorA.client.from('leads').delete().eq('id', leadA.id).select();
    expect(del.data ?? []).toEqual([]);
  });

  it('keeps sales data away from employees but shows them the schedule', async () => {
    const leads = await employeeA.client.from('leads').select('id');
    expect(leads.data).toEqual([]);
    const jobs = await employeeA.client.from('jobs').select('client_name');
    expect(jobs.error).toBeNull();
    expect(jobs.data.map((j) => j.client_name)).toContain('Job A');
    const employees = await employeeA.client.from('employees').select('id');
    expect(employees.data).toEqual([]);
  });

  it('stores pipeline data that used to live in localStorage', async () => {
    const group = await adminA.client.from('lead_groups').insert({ account_id: accountA.id, name: 'Hot' }).select().single();
    expect(group.error).toBeNull();
    const notes = [{ id: '1', text: 'Called', createdAt: new Date().toISOString() }];
    const upd = await adminA.client.from('leads')
      .update({ group_id: group.data.id, schedule_notes: 'Bring quote', note_entries: notes, tags: ['vip'] })
      .eq('id', leadA.id).select().single();
    expect(upd.error).toBeNull();
    expect(upd.data.note_entries).toEqual(notes);
    const otherGroups = await adminB.client.from('lead_groups').select('id');
    expect(otherGroups.data).toEqual([]);
  });
});

describe('legacy users table', () => {
  it('never exposes the password column', async () => {
    await admin().from('users').insert({ id: adminA.id, email: adminA.email, name: 'A', account_id: accountA.id, role: 'admin', password: 'legacy-secret' });
    const own = await adminA.client.from('users').select('id, email');
    expect(own.data).toEqual([{ id: adminA.id, email: adminA.email }]);
    const pw = await adminA.client.from('users').select('password');
    expect(pw.error).not.toBeNull();
    const star = await adminA.client.from('users').select('*');
    expect(star.error).not.toBeNull();
  });
});
