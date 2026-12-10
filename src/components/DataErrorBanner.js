'use client';

import { useEffect, useState } from 'react';
import { DATA_ERROR_EVENT } from '@/lib/dataErrors';

export default function DataErrorBanner() {
  const [error, setError] = useState(null);

  useEffect(() => {
    const onError = (e) => setError(e.detail);
    window.addEventListener(DATA_ERROR_EVENT, onError);
    return () => window.removeEventListener(DATA_ERROR_EVENT, onError);
  }, []);

  if (!error) return null;

  return (
    <div
      role="alert"
      style={{
        position: 'fixed', left: '50%', bottom: '88px', transform: 'translateX(-50%)', zIndex: 1000,
        maxWidth: '560px', width: 'calc(100% - 32px)', background: '#18181B', color: '#FFFFFF',
        borderLeft: '4px solid #DC2626', borderRadius: '8px', padding: '12px 16px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.25)', display: 'flex', gap: '12px', alignItems: 'flex-start',
      }}
    >
      <div style={{ flex: 1, fontSize: '14px', lineHeight: 1.4 }}>
        <strong style={{ display: 'block', marginBottom: '2px' }}>Couldn&apos;t {error.action}</strong>
        <span style={{ color: '#D4D4D8' }}>{error.message} Nothing was saved in its place — try again.</span>
      </div>
      <button
        onClick={() => setError(null)}
        aria-label="Dismiss"
        style={{ background: 'transparent', border: 0, color: '#A1A1AA', cursor: 'pointer', fontSize: '18px', lineHeight: 1 }}
      >
        ×
      </button>
    </div>
  );
}
