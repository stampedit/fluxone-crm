'use client';

import { supabase } from '@/lib/supabase';
import { getCurrentUserSync } from '@/services/authService';

// fetch() for FluxOne API routes: attaches the Supabase access token and the
// selected workspace. The server re-validates both on every request.
export async function authFetch(input, init = {}) {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) {
    const err = new Error('You are signed out. Sign in again.');
    err.code = 'unauthenticated';
    throw err;
  }
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  const accountId = getCurrentUserSync()?.account_id;
  if (accountId) headers.set('x-fluxone-account', accountId);
  return fetch(input, { ...init, headers });
}
