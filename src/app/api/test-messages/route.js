import { generateMessage, generateFollowUp, generateLinkedIn } from '@/services/messageGenerator';

export async function GET() {
  const testCases = [
    {
      name: 'TEST 1: Conversational + Who Handles This (Apartment complex)',
      lead: {
        business_name: 'Sunnyside Apartments',
        contact_name: 'Property Manager',
        city: 'Sioux Falls',
        state: 'SD',
      },
      options: {
        senderName: 'James',
        senderBusiness: 'Minor Cleaning Service',
        senderCity: 'Sioux Falls',
        tone: 'conversational',
        angle: 'whoHandlesThis',
        messageType: 'initial',
      },
    },
    {
      name: 'TEST 2: Direct + Contractor/Post-Construction (General Contractor)',
      lead: {
        business_name: 'Hometown Builders',
        city: 'Sioux Falls',
        state: 'SD',
        category: 'general contractor',
      },
      options: {
        senderName: 'James',
        senderBusiness: 'Minor Cleaning Service',
        senderCity: 'Sioux Falls',
        tone: 'direct',
        angle: 'contractor',
        messageType: 'initial',
      },
    },
    {
      name: 'TEST 3: Professional + Specific Service (Managed Client ABC Cleaning, Property Management)',
      lead: {
        business_name: 'Northland Property Management',
        city: 'Minneapolis',
        state: 'MN',
        category: 'property management',
      },
      options: {
        senderName: 'James',
        clientBusiness: 'ABC Cleaning',
        senderCity: 'Minneapolis',
        tone: 'professional',
        angle: 'specificService',
        messageType: 'initial',
      },
    },
    {
      name: 'TEST 4: Honest generic intro (business name + city only)',
      lead: {
        business_name: 'Lakeside Dental',
        city: 'Sioux Falls',
        state: 'SD',
      },
      options: {
        senderName: 'James',
        senderBusiness: 'Minor Cleaning Service',
        senderCity: 'Sioux Falls',
        tone: 'conversational',
        angle: 'whoHandlesThis',
        messageType: 'initial',
      },
    },
    {
      name: 'TEST 5: Generate 10 messages for 10 different prospects',
      multiple: true,
      leads: [
        { business_name: 'Downtown Law Offices', city: 'Sioux Falls', state: 'SD', category: 'law firm' },
        { business_name: 'Main Street Dental', city: 'Sioux Falls', state: 'SD', category: 'dental' },
        { business_name: 'Riverside Retail Plaza', city: 'Sioux Falls', state: 'SD', category: 'retail' },
        { business_name: 'Pine Ridge Medical', city: 'Sioux Falls', state: 'SD', category: 'medical' },
        { business_name: 'Oakwood Apartments', city: 'Sioux Falls', state: 'SD', category: 'apartment' },
        { business_name: 'Summit Construction', city: 'Sioux Falls', state: 'SD', category: 'construction' },
        { business_name: 'Parkside Property Group', city: 'Sioux Falls', state: 'SD', category: 'property management' },
        { business_name: 'Fitness First Gym', city: 'Sioux Falls', state: 'SD', category: 'gym' },
        { business_name: 'Riverfront Condos', city: 'Sioux Falls', state: 'SD', category: 'condo' },
        { business_name: 'Johnson Contracting', city: 'Sioux Falls', state: 'SD', category: 'contractor' },
      ],
      baseOptions: {
        senderName: 'James',
        senderBusiness: 'Minor Cleaning Service',
        senderCity: 'Sioux Falls',
        tone: 'conversational',
        angle: 'whoHandlesThis',
        messageType: 'initial',
      },
    },
    {
      name: 'LinkedIn example',
      lead: { business_name: 'Maple Grove Offices', city: 'Sioux Falls', state: 'SD', category: 'office' },
      options: {
        senderName: 'James',
        senderBusiness: 'Minor Cleaning Service',
        senderCity: 'Sioux Falls',
        tone: 'networking',
        angle: 'localIntro',
        messageType: 'linkedin',
      },
    },
    {
      name: 'Follow-up sequence example',
      lead: { business_name: 'Cedar View Apartments', city: 'Sioux Falls', state: 'SD', category: 'apartments' },
      options: {
        senderName: 'James',
        senderBusiness: 'Minor Cleaning Service',
        senderCity: 'Sioux Falls',
        tone: 'conversational',
        angle: 'whoHandlesThis',
      },
    },
  ];

  const lines = [];

  const fmt = (msg, indent = '') => {
    lines.push(`${indent}Subject: ${msg.subject || '(none)'}`);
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

    if (tc.multiple) {
      tc.leads.forEach((lead, i) => {
        const msg = generateMessage(lead, { ...tc.baseOptions, variation: i + 1 });
        lines.push(`-- ${i + 1}. ${msg.meta.industry} | ${msg.meta.tone}/${msg.meta.angle} (${msg.meta.wordCount} words) --`);
        msg.body.split('\n').forEach(b => lines.push(`  ${b}`));
      });
    } else if (tc.name.includes('Follow-up sequence')) {
      const initial = generateMessage(tc.lead, { ...tc.options, messageType: 'initial', variation: 1 });
      const followup1 = generateFollowUp(tc.lead, 1, { ...tc.options, variation: 2 });
      const followup2 = generateFollowUp(tc.lead, 2, { ...tc.options, variation: 3, angle: 'specificService' });
      const followup3 = generateFollowUp(tc.lead, 3, { ...tc.options, variation: 4, angle: 'networking' });
      lines.push('-- INITIAL --'); fmt(initial);
      lines.push('-- FOLLOW-UP 1 --'); fmt(followup1);
      lines.push('-- FOLLOW-UP 2 --'); fmt(followup2);
      lines.push('-- FOLLOW-UP 3 --'); fmt(followup3);
    } else if (tc.name.includes('LinkedIn')) {
      const msg = generateLinkedIn(tc.lead, tc.options);
      fmt(msg);
    } else {
      const msg = generateMessage(tc.lead, tc.options);
      fmt(msg);
    }
  });

  return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain' } });
}
