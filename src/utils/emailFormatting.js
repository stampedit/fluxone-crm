export function postalAddressLines(address) {
  const parts = String(address || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 2) return parts;
  const splitAt = Math.ceil(parts.length / 2);
  return [
    parts.slice(0, splitAt).join(', '),
    parts.slice(splitAt).join(', '),
  ].filter(Boolean);
}

export function complianceFooterLines({
  companyName,
  postalAddress = '',
  optOutText = '',
  includePostalAddress = true,
} = {}) {
  const lines = [];
  if (includePostalAddress && postalAddress) {
    lines.push(companyName, ...postalAddressLines(postalAddress), '');
  }
  if (optOutText) lines.push(optOutText);
  return lines.filter((line, index) => line !== '' || (index > 0 && index < lines.length - 1));
}

export function normalizeComplianceText(value) {
  return String(value || '').toLowerCase().replace(/[,.]/g, ' ').replace(/\s+/g, ' ').trim();
}
