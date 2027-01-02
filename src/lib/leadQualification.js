export const normalizeText = (value) => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');

export const resultKey = (business) => String(
  business?.place_id || business?.id || `${business?.name || ''}-${business?.address || business?.formatted_address || ''}`
);

export const businessDuplicateKeys = (business) => {
  const name = normalizeText(business?.business_name || business?.businessName || business?.name);
  const address = normalizeText(business?.address || business?.formatted_address);
  const city = normalizeText(business?.city);
  const state = normalizeText(business?.state);
  const email = normalizeText(business?.email || business?.primary_contact_email);
  return [
    email ? `email:${email}` : null,
    name ? `business:${name}|${address}|${city}|${state}` : null,
  ].filter(Boolean);
};

export const qualifyBusiness = (business, searchIndustry = '') => {
  let score = 0;
  if (business?.email) score += 35;
  if ((business?.contacts || []).length) score += 15;
  if (business?.phone || business?.formatted_phone_number) score += 20;
  if (business?.website) score += 10;
  if ((business?.rating || 0) >= 4) score += 5;
  if ((business?.user_ratings_total || business?.reviews_count || 0) >= 10) score += 5;
  const haystack = normalizeText(`${business?.name || ''} ${(business?.types || []).join(' ')} ${business?.category || ''}`);
  if (searchIndustry && haystack.includes(normalizeText(searchIndustry).split(' ')[0])) score += 10;
  score = Math.min(score, 100);
  return { score, qualified: score >= 50, priority: score >= 75 ? 'High' : score >= 50 ? 'Medium' : 'Low' };
};
