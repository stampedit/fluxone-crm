'use client';

import { useEffect } from 'react';

const mediaQuery = '(prefers-color-scheme: dark)';

export function selectedThemeMode() {
  if (typeof window === 'undefined') return 'system';
  return localStorage.getItem('fluxone-theme') || 'system';
}

export function applyThemeMode(mode = selectedThemeMode()) {
  if (typeof window === 'undefined') return 'light';
  const systemDark = window.matchMedia(mediaQuery).matches;
  const effective = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;
  document.documentElement.dataset.theme = effective;
  document.documentElement.dataset.themeMode = mode;
  return effective;
}

export function setThemeMode(mode) {
  if (!['system', 'light', 'dark'].includes(mode)) return;
  localStorage.setItem('fluxone-theme', mode);
  applyThemeMode(mode);
  window.dispatchEvent(new CustomEvent('fluxone-theme-change', { detail: { mode } }));
}

export default function ThemeProvider({ children }) {
  useEffect(() => {
    const media = window.matchMedia(mediaQuery);
    const apply = () => applyThemeMode();
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, []);
  return children;
}
