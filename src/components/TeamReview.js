'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getCurrentUserSync } from '@/services/authService';

const FLAG_LABELS = {
  admin_role_claimed: 'Old profile claimed admin',
  unknown_role: 'Old profile had an unknown role',
  matched_by_email_only: 'Matched by email, not by user ID',
  email_unconfirmed: 'Email not confirmed',
  multiple_accounts: 'Linked to more than one workspace',
};

const STATUS_STYLE = {
  active: { background: '#f0fdf4', color: '#15803d', label: 'Active' },
  pending: { background: '#fffbeb', color: '#b45309', label: 'Needs review' },
  rejected: { background: '#f3f4f6', color: '#71717A', label: 'Rejected' },
};

export default function TeamReview() {
  const accountId = getCurrentUserSync()?.account_id;
  const [team, setTeam] = useState(null);
  const [error, setError] = useState('');
  const [roles, setRoles] = useState({});
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc('account_team', { p_account_id: accountId });
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setError('');
    setTeam(data || []);
  }, [accountId]);

  useEffect(() => {
    let active = true;
    supabase.rpc('account_team', { p_account_id: accountId }).then(({ data, error: rpcError }) => {
      if (!active) return;
      if (rpcError) setError(rpcError.message);
      else setTeam(data || []);
    });
    return () => { active = false; };
  }, [accountId]);

  const review = async (member, decision) => {
    setBusy(member.user_id);
    const { error: rpcError } = await supabase.rpc('review_membership', {
      p_account_id: accountId,
      p_user_id: member.user_id,
      p_decision: decision,
      p_role: roles[member.user_id] || member.role,
    });
    setBusy(null);
    if (rpcError) setError(rpcError.message);
    else load();
  };

  if (error) return <p style={{ color: '#DC2626' }}>{error}</p>;
  if (!team) return <p style={{ color: '#71717A' }}>Loading team…</p>;

  const pendingCount = team.filter((m) => m.status === 'pending').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {pendingCount > 0 && (
        <div style={{ padding: '12px 16px', borderRadius: '10px', background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: '14px' }}>
          {pendingCount} login{pendingCount === 1 ? '' : 's'} came from the old users table and can&apos;t sign in until you approve them. Approve only people you recognise.
        </div>
      )}
      {team.map((m) => {
        const style = STATUS_STYLE[m.status] || STATUS_STYLE.rejected;
        return (
          <div key={m.user_id} style={{ border: '1px solid #E5E7EB', borderRadius: '12px', padding: '14px 16px', background: '#fff', display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, color: '#18181B', wordBreak: 'break-all' }}>{m.email}</div>
              <div style={{ fontSize: '13px', color: '#71717A' }}>
                {m.role} · {m.source === 'legacy_users' ? 'from old users table' : m.source === 'owner_confirmed' ? 'owner' : 'invited'}
                {m.last_sign_in_at ? ` · last sign-in ${new Date(m.last_sign_in_at).toLocaleDateString()}` : ' · never signed in'}
              </div>
              {m.review_flags?.length > 0 && (
                <ul style={{ margin: '6px 0 0', paddingLeft: '18px', fontSize: '12px', color: '#b45309' }}>
                  {m.review_flags.map((f) => <li key={f}>{FLAG_LABELS[f] || f}</li>)}
                </ul>
              )}
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: 600, background: style.background, color: style.color }}>{style.label}</span>
              {m.status === 'pending' && (
                <>
                  <select
                    aria-label={`Role for ${m.email}`}
                    value={roles[m.user_id] || m.role}
                    onChange={(e) => setRoles((r) => ({ ...r, [m.user_id]: e.target.value }))}
                    className="form-input"
                    style={{ width: 'auto', padding: '6px 8px' }}
                  >
                    <option value="employee">Employee</option>
                    <option value="operator">Operator</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button className="btn btn-primary btn-sm" disabled={busy === m.user_id} onClick={() => review(m, 'approve')}>Approve</button>
                  <button className="btn btn-outline btn-sm" disabled={busy === m.user_id} onClick={() => review(m, 'reject')}>Reject</button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
