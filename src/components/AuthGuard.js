'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { verifySession, onAuthStateChange } from '@/services/authService';

export default function AuthGuard({ children }) {
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const router = useRouter();

  useEffect(() => {
    let active = true;
    const stuck = setTimeout(() => {
      if (active) setState({ status: 'error', message: 'Could not verify your session. Check your connection and try again.' });
    }, 15000);
    verifySession().then((result) => {
      clearTimeout(stuck);
      if (!active) return;
      if (result.status === 'signed_out') router.replace('/login');
      setState(result);
    });
    return () => { active = false; clearTimeout(stuck); };
  }, [attempt, router]);

  useEffect(() => {
    const { data } = onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setState({ status: 'signed_out' });
        router.replace('/login');
      }
    });
    // Back/forward cache restores a frozen page; re-verify instead of trusting it.
    const onPageShow = (e) => {
      if (e.persisted) {
        setState({ status: 'loading' });
        setAttempt((n) => n + 1);
      }
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      data?.subscription?.unsubscribe();
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [router]);

  const retry = () => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  };

  if (state.status === 'ok') return <>{children}</>;
  if (state.status === 'signed_out') return null;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-secondary, #FAFAFA)', padding: '20px' }}>
      <div className="card" style={{ maxWidth: '420px', width: '100%' }}>
        <div className="card-body" style={{ textAlign: 'center' }}>
          {state.status === 'loading' ? (
            <p style={{ color: '#71717A' }}>Checking your session…</p>
          ) : (
            <>
              <h2 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '8px', color: '#18181B' }}>Can&apos;t open FluxOne</h2>
              <p style={{ color: '#71717A', marginBottom: '16px' }}>{state.message}</p>
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                {!['no_workspace', 'pending_approval'].includes(state.code) && (
                  <button className="btn btn-primary" onClick={retry}>Try again</button>
                )}
                <button className="btn btn-secondary" onClick={() => router.replace('/login')}>Go to sign in</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
