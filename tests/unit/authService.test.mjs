import { describe, it, expect, vi, beforeEach } from 'vitest';

const auth = {
  signInWithPassword: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
  getSession: vi.fn(),
  getUser: vi.fn(),
};
const rpc = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { auth, rpc } }));

const store = new Map();
globalThis.window = globalThis.window || {};
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const { login, verifySession, getCurrentUserSync, hasPermission } = await import('@/services/authService');
const { permissionsForRole } = await import('@/lib/permissions');

const authUser = { id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.test', user_metadata: {} };
const accountId = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
});

describe('login', () => {
  it('never grants offline access when Supabase is unreachable', async () => {
    auth.signInWithPassword.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(login('owner@example.test', 'pw')).rejects.toThrow(/Could not reach/);
    expect(getCurrentUserSync()).toBeNull();
    expect(store.size).toBe(0);
  });

  it('rejects invalid credentials', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: { message: 'Invalid login credentials', status: 400 } });
    await expect(login('owner@example.test', 'bad')).rejects.toThrow('Invalid login credentials');
    expect(getCurrentUserSync()).toBeNull();
  });

  it('takes role and account from the database membership', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: { user: authUser }, error: null });
    rpc.mockResolvedValue({ data: [{ account_id: accountId, account_name: 'Acme', role: 'operator' }], error: null });
    const user = await login('owner@example.test', 'pw');
    expect(rpc).toHaveBeenCalledWith('current_memberships');
    expect(user.role).toBe('operator');
    expect(user.account_id).toBe(accountId);
    expect(user.permissions).toEqual(permissionsForRole('operator'));
    expect(hasPermission('leads.delete')).toBe(false);
  });

  it('signs out and refuses access when the login has no workspace', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: { user: authUser }, error: null });
    rpc.mockResolvedValue({ data: [], error: null });
    await expect(login('owner@example.test', 'pw')).rejects.toThrow(/not linked to a FluxOne workspace/);
    expect(auth.signOut).toHaveBeenCalled();
    expect(getCurrentUserSync()).toBeNull();
  });
});

describe('pending approval', () => {
  it('explains that access is waiting for the owner', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: { user: authUser }, error: null });
    rpc.mockImplementation(async (fn) => fn === 'pending_memberships'
      ? { data: [{ account_id: accountId, account_name: 'Acme' }], error: null }
      : { data: [], error: null });
    await expect(login('owner@example.test', 'pw')).rejects.toMatchObject({ code: 'pending_approval' });
    expect(auth.signOut).toHaveBeenCalled();
    expect(getCurrentUserSync()).toBeNull();
  });
});

describe('cached identity', () => {
  it('ignores legacy offline users and recomputes permissions from role', () => {
    store.set('currentUser', JSON.stringify({ id: 'offline-user-1', offline: true, role: 'admin', account_id: accountId }));
    expect(getCurrentUserSync()).toBeNull();
    store.set('currentUser', JSON.stringify({ id: authUser.id, role: 'employee', permissions: permissionsForRole('admin'), account_id: accountId }));
    expect(getCurrentUserSync().permissions).toEqual(permissionsForRole('employee'));
  });

  it('gives unknown roles no permissions', () => {
    expect(permissionsForRole('superuser')).toEqual([]);
    expect(permissionsForRole(undefined)).toEqual([]);
  });
});

describe('verifySession', () => {
  it('clears the cache when there is no Supabase session', async () => {
    store.set('currentUser', JSON.stringify({ id: authUser.id, role: 'admin', account_id: accountId }));
    auth.getSession.mockResolvedValue({ data: { session: null } });
    expect(await verifySession()).toEqual({ status: 'signed_out' });
    expect(getCurrentUserSync()).toBeNull();
  });

  it('reports a retryable error instead of granting access when offline', async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: 't' } } });
    auth.getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } });
    const result = await verifySession();
    expect(result.status).toBe('error');
  });
});
