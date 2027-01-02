import { generateMessage } from '@/services/messageGenerator';
import { requireMember } from '@/lib/server/auth';

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  const testCases = [
    {
      name: '1. Apartment complex in Sioux Falls',
      lead: {
        business_name: 'Sioux Falls Apartments',
        contact_name: 'Sarah Johnson',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'apartment',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '2. Property management company in Sioux Falls',
      lead: {
        business_name: 'Prairie Property Management',
        contact_name: 'Mike Thompson',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'property management',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '3. General contractor in Sioux Falls',
      lead: {
        business_name: 'Hometown Builders',
        contact_name: 'Chris Anderson',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'general contractor',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '4. Dental office in Sioux Falls',
      lead: {
        business_name: 'Lakeside Dental',
        contact_name: 'Dr. Emily White',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'dental',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '5. Law firm in Sioux Falls',
      lead: {
        business_name: 'Downtown Law Offices',
        contact_name: 'Robert Clark',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'law firm',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '6. Car dealership in Sioux Falls',
      lead: {
        business_name: 'Sioux Falls Auto Sales',
        contact_name: 'Dave Miller',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'car dealership',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '7. Church in Sioux Falls',
      lead: {
        business_name: 'Grace Community Church',
        contact_name: 'Pastor John Baker',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'church',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '8. Unknown business type in Sioux Falls',
      lead: {
        business_name: 'Acme Services',
        contact_name: 'Alex Johnson',
        city: 'Sioux Falls',
        state: 'SD',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '9. Business with NO contact first name',
      lead: {
        business_name: 'Sioux Falls Apartments',
        contact_name: '',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'apartment',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
    {
      name: '10. Business with NO city',
      lead: {
        business_name: 'Prairie Property Management',
        contact_name: 'Mike Thompson',
        category: 'property management',
      },
      options: { senderName: 'James', senderBusiness: 'Minor Cleaning Service', messageType: 'initial' },
    },
  ];

  const lines = [];

  const fmt = (msg, indent = '') => {
    lines.push(`${indent}Subject: ${msg.subject || '(none)'}`);
    lines.push(`${indent}Template: ${msg.meta.industry}`);
    lines.push(`${indent}Word count: ${msg.meta.wordCount}`);
    if (msg.meta.issues && msg.meta.issues.length) {
      lines.push(`${indent}Quality issues: ${msg.meta.issues.map(i => i.message).join(' | ')}`);
    }
    lines.push(`${indent}Body:`);
    msg.body.split('\n').forEach(b => lines.push(`${indent}  ${b}`));
  };

  testCases.forEach(tc => {
    lines.push('');
    lines.push(`=== ${tc.name} ===`);
    const msg = generateMessage(tc.lead, tc.options);
    fmt(msg);
  });

  return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain' } });
}
