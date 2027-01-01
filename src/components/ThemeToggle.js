'use client';

import { useEffect, useState } from 'react';
import { selectedThemeMode, setThemeMode } from '@/components/ThemeProvider';

const labels = { system: 'Auto', light: 'Light', dark: 'Dark' };
const nextMode = { system: 'light', light: 'dark', dark: 'system' };

export default function ThemeToggle({ compact = false }) {
  const [mode, setMode] = useState('system');

  useEffect(() => {
    const sync = () => setMode(selectedThemeMode());
    sync();
    window.addEventListener('fluxone-theme-change', sync);
    return () => window.removeEventListener('fluxone-theme-change', sync);
  }, []);

  const icons = {
    system: (
      <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9"/><path d="M12 3v18"/><path d="M12 3a9 9 0 0 1 0 18" fill="currentColor" stroke="none" opacity=".35"/>
      </svg>
    ),
    light: (
      <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>
      </svg>
    ),
    dark: (
      <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/>
      </svg>
    ),
  };

  return (
    <button
      type="button"
      className={compact ? 'theme-toggle theme-toggle-compact' : 'theme-toggle'}
      onClick={() => setThemeMode(nextMode[mode])}
      aria-label={`Theme preference: ${labels[mode]}. Activate to change theme.`}
      title={`Theme: ${labels[mode]}`}
    >
      {icons[mode]}
      <span>{labels[mode]}</span>
    </button>
  );
}
