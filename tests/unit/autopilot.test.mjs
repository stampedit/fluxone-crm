import { describe, expect, it } from 'vitest';
import { extractPublicContacts, qualifyLead } from '@/lib/server/autopilot';

describe('Autopilot deterministic research helpers', () => {
  it('extracts usable public contacts without asset or placeholder addresses', () => {
    const contacts = extractPublicContacts(`
      <a href="mailto:office@fluxone.test">Email</a>
      <img src="logo@example.png">
      noreply@fluxone.test team@fluxone.test
    `);
    expect(contacts.map((contact) => contact.email)).toEqual(['office@fluxone.test', 'team@fluxone.test']);
  });

  it('qualifies a targeted local lead with a usable contact', () => {
    const result = qualifyLead(
      {
        business_name: 'Downtown Property Management',
        category: 'property management',
        city: 'Sioux Falls',
        state: 'SD',
        website: 'https://example.com',
        email: 'office@example.com',
        reviews_count: 12,
      },
      { pageTitle: 'Property management in Sioux Falls' },
      [{ email: 'office@example.com', source: 'website', confidence: 0.9 }],
      { target_industries: ['property_management'], service_area: 'Sioux Falls, SD' },
    );
    expect(result.qualified).toBe(true);
    expect(result.score).toBeGreaterThanOrEqual(65);
    expect(result.matchedIndustries).toContain('property_management');
  });

  it('recognizes additional owner-selected target industries', () => {
    const result = qualifyLead(
      {
        business_name: 'Sioux Falls Fitness Center',
        category: 'fitness center',
        city: 'Sioux Falls',
        state: 'SD',
        website: 'https://example.com',
        email: 'office@example.com',
      },
      { pageTitle: 'Fitness center' },
      [{ email: 'office@example.com', source: 'website', confidence: 0.9 }],
      { target_industries: ['fitness_centers'], service_area: 'Sioux Falls, SD' },
    );
    expect(result.qualified).toBe(true);
    expect(result.matchedIndustries).toContain('fitness_centers');
  });

  it('does not qualify a lead without a usable public contact path', () => {
    const result = qualifyLead(
      { business_name: 'Sioux Falls Industrial Facility', category: 'warehouse', city: 'Sioux Falls', state: 'SD' },
      { pageTitle: 'Industrial warehouse' },
      [],
      { target_industries: ['industrial_facilities'], service_area: 'Sioux Falls, SD' },
    );
    expect(result.qualified).toBe(false);
    expect(result.hasContact).toBe(false);
  });
});
