// Surfaces database failures to the user instead of silently falling back to
// browser storage. DataErrorBanner listens for these events.
export const DATA_ERROR_EVENT = 'fluxone:data-error';

export function reportDataError(action, error) {
  const message = error?.message || String(error || 'Unknown error');
  console.error(`Failed to ${action}:`, message);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DATA_ERROR_EVENT, { detail: { action, message, at: Date.now() } }));
  }
}
