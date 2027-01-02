import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };

export const admin = () => createClient(url(), process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
export const anon = () => createClient(url(), process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, opts);

export async function createAccount(name = `Test ${randomUUID().slice(0, 8)}`) {
  const { data, error } = await admin().from('accounts').insert({ name }).select().single();
  if (error) throw error;
  return data;
}

// Creates a confirmed auth user, optionally a member of `accountId` with `role`,
// and returns a signed-in client plus its access token.
export async function createUser({ accountId, role } = {}) {
  const email = `test-${randomUUID()}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { data, error } = await admin().auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  if (accountId) {
    const { error: mErr } = await admin().from('account_members').insert({ account_id: accountId, user_id: data.user.id, role });
    if (mErr) throw mErr;
  }
  const client = anon();
  const { data: session, error: sErr } = await client.auth.signInWithPassword({ email, password });
  if (sErr) throw sErr;
  return { id: data.user.id, email, password, client, token: session.session.access_token };
}
