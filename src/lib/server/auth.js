import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

export const jsonError = (status, code, message) => NextResponse.json({ error: message, code }, { status });

// Authenticates an API request from its Supabase access token and resolves the
// caller's account membership and role from the database (never from the client).
// An optional `x-fluxone-account` header selects among the caller's own memberships.
export async function requireMember(request, { roles } = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !anonKey) return { response: jsonError(503, 'auth_not_configured', 'Authentication is not configured on the server.') };

  const match = (request.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!match) return { response: jsonError(401, 'unauthenticated', 'Sign in required.') };
  const token = match[1].trim();

  const supabase = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  let user;
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) return { response: jsonError(401, 'unauthenticated', 'Your session is invalid or expired. Sign in again.') };
    user = data.user;
  } catch {
    return { response: jsonError(503, 'auth_unavailable', 'Could not reach the authentication service.') };
  }

  const { data: memberships, error: membershipError } = await supabase.rpc('current_memberships');
  if (membershipError) return { response: jsonError(503, 'membership_unavailable', 'Could not verify your workspace access.') };
  if (!memberships?.length) return { response: jsonError(403, 'no_workspace', 'This login is not linked to a FluxOne workspace.') };

  const requested = request.headers.get('x-fluxone-account');
  const membership = requested ? memberships.find((m) => m.account_id === requested) : memberships[0];
  if (!membership) return { response: jsonError(403, 'forbidden', 'You do not have access to that workspace.') };
  if (roles && !roles.includes(membership.role)) return { response: jsonError(403, 'forbidden', 'Your role does not allow this action.') };

  return { user, membership, supabase };
}
