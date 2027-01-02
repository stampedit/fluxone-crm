// Human-first outreach message generator for FluxOne
// No external AI/LLM is used. Messages are assembled from verified lead data and
// human-written, industry-aware fragments, then passed through a quality check.

import { complianceFooterLines } from '@/utils/emailFormatting';

const TONES = ['conversational', 'direct', 'networking', 'professional', 'ultraShort'];
const ANGLES = ['whoHandlesThis', 'localIntro', 'specificService', 'contractor', 'networking'];
const MESSAGE_TYPES = ['initial', 'shortDirect', 'walkthroughInvite', 'backupOffer', 'followup1', 'followup2', 'followup3', 'interestedResponse', 'walkthroughConfirmation', 'proposalFollowup', 'reengagement', 'linkedin'];

const INDUSTRY_KEYWORDS = {
  property_management: ['property management', 'property manager', 'real estate', 'realtor', 'realty', 'property group', 'apartment management', 'leasing', 'residential property management'],
  apartments: ['apartment', 'apartments', 'multifamily', 'multi-family', 'condo', 'condominium', 'apartment building', 'apartment complex', 'residential complex', 'student housing'],
  contractors: ['general contractor', 'contractor', 'remodeling', 'renovation', 'builder', 'home builder', 'custom home', 'remodeler', 'roofing contractor'],
  construction: ['construction', 'construction company', 'commercial construction', 'general construction', 'construction services', 'site work', 'builder'],
  dental: ['dental', 'dentist', 'dentistry', 'orthodontist', 'oral surgeon', 'dental office', 'dental clinic'],
  medical: ['medical', 'doctor', 'clinic', 'health', 'physician', 'urgent care', 'medical office', 'healthcare', 'primary care'],
  office: ['office', 'law firm', 'attorney', 'accounting', 'cpa', 'consulting', 'financial', 'insurance', 'professional', 'legal services', 'marketing agency', 'technology'],
  retail: ['retail', 'store', 'shop', 'showroom', 'salon', 'boutique', 'supermarket', 'grocery', 'mall', 'spa'],
  automotive: ['automotive dealership', 'car dealership', 'auto dealership', 'car dealer', 'auto sales', 'vehicle showroom', 'automobile dealer'],
  industrial: ['manufacturing', 'industrial', 'warehouse', 'distribution center', 'logistics', 'factory', 'production facility', 'fulfillment'],
  fitness: ['fitness center', 'gym', 'health club', 'athletic club', 'training center', 'yoga studio', 'fitness'],
  restaurant: ['restaurant', 'cafe', 'coffee shop', 'bar and grill', 'dining', 'food service', 'bakery'],
  financial: ['bank', 'credit union', 'financial institution', 'financial services', 'wealth management'],
  education: ['school', 'academy', 'educational facility', 'learning center', 'college', 'university', 'daycare', 'training school'],
  church: ['church', 'religious', 'ministry', 'faith', 'fellowship', 'worship', 'parish', 'congregation'],
  property_service: ['property service', 'facility', 'facilities', 'maintenance', 'janitorial', 'cleaning service', 'property care', 'management company', 'building maintenance'],
  general: [],
};

const NON_PERSON_NAMES = new Set([
  'property', 'manager', 'office', 'front', 'desk', 'info', 'support', 'admin', 'team', 'department',
  'contact', 'service', 'general', 'owner', 'owner\'s', 'help', 'billing', 'sales', 'hello', 'reservations',
  'info@', 'contact@', 'admin@', 'sales@', 'support@'
]);

const BANNED_PHRASES = [
  'i hope this email finds you well',
  'i hope you\'re having a great week',
  'we specialize in',
  'we are a leading provider',
  'are you looking for',
  'take your business to the next level',
  'transform your',
  'unlock',
  'revolutionize',
  'elevate your',
  'streamline your',
  'i wanted to reach out and introduce',
  'we\'d love the opportunity',
  'at fluxone, we pride ourselves',
  'your trusted partner',
  'top-notch services',
  'top notch',
  'competitive pricing',
  'look no further',
  'don\'t miss out',
  'schedule your free consultation today',
  'let\'s hop on a quick 15-minute call',
  'let\'s hop on a quick 15 minute call',
  'would you be available for a quick call this week',
  'limited time offer',
  'free quote',
  'free consultation',
  'no obligation',
  'first month 20% off',
  'act now',
  'exclusive offer',
  'best ever',
  'unbeatable',
  'we understand the unique challenges',
  'cutting-edge',
  'game-changer',
  'game changer',
  'revolutionary',
  'synergy',
  'leverage',
  'maximize your',
  'optimize your',
  'drive results',
  'proven track record',
  'industry-leading',
  'industry leading',
  'world-class',
  'world class',
  'award-winning',
  'award winning',
  'scalable solution',
  'end-to-end',
  'seamless',
  'disrupt',
  'innovative',
  'best-in-class',
  'best in class',
  'next generation',
  'next-generation',
  'turn-key',
  'turnkey',
  'robust',
  'holistic',
  'mission-critical',
];

const FAKE_CLAIM_PATTERNS = [
  /\bi\s+noticed\s+you['']?re\s+(expanding|hiring|growing|looking|moving)/i,
  /\bi\s+saw\s+you['']?re\s+(hiring|expanding|looking|growing|moving)/i,
  /\b(current\s+(vendor|cleaner|cleaning\s+company|provider))\b/i,
  /\byour\s+(current|existing)\s+(vendor|cleaner|cleaning|pain\s+point|problem|need)\b/i,
  /\byou\s+(need|are\s+looking\s+for)\s+(a|an)\s+(new\s+)?(cleaning|cleaner|vendor)/i,
  /\byou\s+are\s+(expanding|growing|hiring|struggling\s+with)/i,
  /\byour\s+facility\s+(needs|requires|is\s+struggling)/i,
  /\bsounds\s+like\s+you/i,
  /\blooks\s+like\s+you\s+are/i,
  /\bi\s+noticed\s+your\s+(business|company)\s+is\s+(expanding|growing|hiring|moving)/i,
  /\byour\s+(employees|team|staff|customers|clients)\s+(are|must\s+be|have\s+been)/i,
  /\bthis\s+would\s+be\s+perfect\s+for\s+you\b/i,
  /\bwe\s+can\s+(fix|solve|address)\s+your\b/i,
];

const COMMON_MISSPELLINGS = {
  'recieve': 'receive',
  'seperate': 'separate',
  'accomodate': 'accommodate',
  'occured': 'occurred',
  'definately': 'definitely',
  'occurance': 'occurrence',
  'maintainance': 'maintenance',
  'convienent': 'convenient',
  'neccessary': 'necessary',
  'publically': 'publicly',
  'arguement': 'argument',
  'calender': 'calendar',
  'supercede': 'supersede',
  'weild': 'wield',
  'independant': 'independent',
  'occassionally': 'occasionally',
  'persistant': 'persistent',
  'existance': 'existence',
  'suprise': 'surprise',
  'tommorow': 'tomorrow',
  'untill': 'until',
};

// --- MCS Email Templates ---
// Placeholders: {{greeting}}, {{firstName}}, {{businessName}}, {{city}}
// Conditional city phrase: {{#city}} ... {{/city}} is included only when city is present.

const EMAIL_TEMPLATES = [
  {
    id: 'mcs-propertyManagement',
    name: 'Property Management',
    industries: ['property_management'],
    messageType: 'initial',
    subject: 'Cleaning Services for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out to see if {{businessName}} has any current or upcoming cleaning needs.

We provide commercial cleaning{{#city}} throughout {{city}}{{/city}} and work with property managers and apartment communities for:

- Apartment and move-out turnovers
- Common-area cleaning
- Leasing and management offices
- Recurring janitorial service
- Deep cleaning
- Additional or backup cleaning coverage

Whether you're looking for a new cleaning provider, need help with upcoming turnovers, or simply want another reliable company to have on file, we'd be happy to help.

If you have a property that needs service, send me the location and what you're looking to have cleaned. I can put together an estimate or schedule a walkthrough.

Thank you,

`,
  },
  {
    id: 'mcs-apartments',
    name: 'Apartments / Multifamily',
    industries: ['apartments'],
    messageType: 'initial',
    subject: 'Cleaning Services for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out to see if {{businessName}} has any current or upcoming cleaning needs.

We work with apartment communities and property teams{{#city}} throughout {{city}}{{/city}} and can help with:

- Apartment turnovers
- Move-out cleaning
- Common areas
- Leasing offices
- Recurring cleaning
- Deep cleaning
- Additional cleaning coverage

If you have upcoming turnovers, need recurring service, or are considering another cleaning provider, we'd be happy to help.

Feel free to send me the property location and what you're looking to have cleaned. I can provide an estimate or schedule a walkthrough.

Thank you,

`,
  },
  {
    id: 'mcs-construction',
    name: 'General Contractors / Construction',
    industries: ['contractors', 'construction'],
    messageType: 'initial',
    subject: 'Post-Construction Cleaning for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out to see if {{businessName}} has any current or upcoming projects that need post-construction cleaning.

We provide cleaning support for contractors and construction teams, including:

- Rough and final cleaning
- Dust and debris removal
- Interior glass cleaning
- Floor cleaning
- Restrooms and common areas
- Final touch-ups before turnover

We can help with one-time projects or become an additional cleaning subcontractor your team can call when needed.

If you have a project coming up, feel free to send over the location, approximate square footage, and expected completion date. I'd be happy to review it and provide pricing.

Thank you,

`,
  },
  {
    id: 'mcs-professionalOffice',
    name: 'Professional Offices',
    industries: ['office'],
    messageType: 'initial',
    subject: 'Cleaning Services for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out to see if {{businessName}} has any current cleaning needs or is considering another cleaning provider.

We provide recurring commercial cleaning{{#city}} throughout {{city}}{{/city}}, including:

- Offices and workspaces
- Restrooms
- Break rooms and kitchens
- Conference rooms
- Floors and common areas
- Trash removal

We offer flexible evening and weekend service and can build the cleaning schedule around what your facility actually needs.

If you're currently looking for service, I'd be happy to stop by for a walkthrough and put together an estimate.

Thank you,

`,
  },
  {
    id: 'mcs-dentalMedical',
    name: 'Dental / Medical',
    industries: ['dental', 'medical'],
    messageType: 'initial',
    subject: 'Cleaning Services for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out to see if {{businessName}} has any current or upcoming cleaning needs.

We provide recurring commercial cleaning{{#city}} throughout {{city}}{{/city}} and can build a schedule around your office hours and facility needs.

Services can include offices, waiting and common areas, restrooms, staff areas, floors, trash removal, and other agreed-upon cleaning needs.

If you're considering a new cleaning company or would simply like another provider to have on file, I'd be happy to schedule a walkthrough and provide an estimate.

Thank you,

`,
  },
  {
    id: 'mcs-retailShowroom',
    name: 'Retail / Showroom / Dealership',
    industries: ['retail'],
    messageType: 'initial',
    subject: 'Cleaning Services for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out to see if {{businessName}} has any current cleaning needs.

We provide recurring commercial cleaning for businesses{{#city}} throughout {{city}}{{/city}}, including:

- Showrooms and customer areas
- Offices
- Restrooms
- Break rooms
- Floors
- Trash removal
- Common areas

We can provide regular scheduled service or additional coverage when your current team needs help.

If you're looking for cleaning service, I'd be happy to stop by, learn what you need, and provide an estimate.

Thank you,

`,
  },
  {
    id: 'mcs-church',
    name: 'Churches / Religious Facilities',
    industries: ['church'],
    messageType: 'initial',
    subject: 'Cleaning Services for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out to see if {{businessName}} has any current or upcoming cleaning needs.

We provide cleaning for churches and facilities{{#city}} throughout {{city}}{{/city}}, including:

- Worship and gathering areas
- Offices
- Restrooms
- Classrooms
- Kitchens and fellowship areas
- Floors and common areas
- Additional cleaning for events

We can provide recurring service or additional coverage for events and busy periods.

If you're currently looking for cleaning help, I'd be happy to schedule a walkthrough and put together an estimate.

Thank you,

`,
  },
  {
    id: 'mcs-universal',
    name: 'Universal Fallback',
    industries: ['general'],
    messageType: 'initial',
    subject: 'Cleaning Services for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out to see if {{businessName}} has any current or upcoming cleaning needs.

We provide commercial cleaning{{#city}} throughout {{city}}{{/city}} and can help with recurring service, deep cleaning, move-outs, additional coverage, and other facility cleaning needs.

If you're currently looking for a cleaning company or would simply like another reliable provider to have on file, I'd be happy to learn more about your facility and provide an estimate.

Thank you for your time, and I hope we have an opportunity to work together.

Best,

`,
  },
  {
    id: 'mcs-industryAdaptive',
    name: 'Industry-adaptive introduction',
    industries: ['automotive', 'industrial', 'fitness', 'restaurant', 'financial', 'education'],
    messageType: 'initial',
    subject: 'Cleaning at {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}, a local commercial cleaning company{{#city}} serving {{city}}{{/city}}.

I wanted to see if you're currently satisfied with your cleaning service or would be open to having another option available. We provide {{serviceMention}} for {{industryLabel}}, with scheduling built around the way your facility is used.

I'd be happy to stop by for a quick walkthrough and provide a straightforward quote.

Thanks,

`,
  },
  {
    id: 'mcs-shortDirect',
    name: 'Short direct outreach',
    industries: [],
    messageType: 'shortDirect',
    subject: 'Cleaning at {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}{{ifSenderCity}} in {{senderCity}}{{/ifSenderCity}}. I wanted to ask who handles cleaning at {{businessName}}.

If you use an outside cleaning company — or need one for backup or additional coverage — I'd be glad to be another option.

Who would be the best person to speak with?

Thanks,`,
  },
  {
    id: 'mcs-walkthroughInvite',
    name: 'Walkthrough or quote invitation',
    industries: [],
    messageType: 'walkthroughInvite',
    subject: 'Walkthrough at {{businessName}}?',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. I'm reaching out because cleaning needs can be hard to price accurately without seeing the space.

If {{businessName}} is considering cleaning service now or later this year, I'd be happy to stop by for a quick walkthrough and provide a straightforward quote based on the actual scope.

Would a short walkthrough be useful?

Thanks,`,
  },
  {
    id: 'mcs-backupOffer',
    name: 'Backup cleaning company offer',
    industries: [],
    messageType: 'backupOffer',
    subject: 'Backup cleaning option for {{businessName}}',
    body: `{{greeting}}

My name is {{senderFirstName}}, owner of {{senderBusiness}}. Even if your current cleaning arrangement is working, some businesses like having another local company on file for additional coverage, deep cleaning, move-outs, or unexpected gaps.

If that would be useful for {{businessName}}, I'd be happy to learn what you have in place and where another option could help.

Would it make sense to keep our information on file?

Thanks,`,
  },
  {
    id: 'mcs-followup3',
    name: 'Final check-in',
    industries: [],
    messageType: 'followup3',
    subject: 'Re: Cleaning at {{businessName}}',
    body: `{{greeting}}

I'll close the loop here. I just wanted to make sure my note about cleaning service for {{businessName}} reached the right person.

If cleaning is already handled, no problem. If another local option would help now or later, feel free to reply and I'll be happy to help.

Thanks,`,
  },
  {
    id: 'mcs-interestedResponse',
    name: 'Interested prospect response',
    industries: [],
    messageType: 'interestedResponse',
    subject: 'Re: Cleaning at {{businessName}}',
    body: `{{greeting}}

Thanks for your interest. The easiest next step is usually a short walkthrough so I can understand the space, frequency and priorities before giving you an accurate quote.

I can work around your business hours and keep the visit brief. Are there one or two times that would work for you?

Thanks,`,
  },
  {
    id: 'mcs-walkthroughConfirmation',
    name: 'Walkthrough confirmation',
    industries: [],
    messageType: 'walkthroughConfirmation',
    subject: 'Confirming the walkthrough at {{businessName}}',
    body: `{{greeting}}

I'm confirming our walkthrough at {{businessName}}. I'll keep it efficient and focus on the areas, frequency and cleaning priorities that matter most to you.

If anything about the timing or location needs to change, just reply and I'll adjust.

Thanks,`,
  },
  {
    id: 'mcs-proposalFollowup',
    name: 'Proposal follow-up',
    industries: [],
    messageType: 'proposalFollowup',
    subject: 'Cleaning proposal for {{businessName}}',
    body: `{{greeting}}

I wanted to make sure the cleaning proposal for {{businessName}} reached you and see if you had any questions about the scope, schedule or pricing.

If anything needs to be adjusted to fit the way your facility operates, I'm happy to review it with you.

Would you like me to clarify or update anything?

Thanks,`,
  },
  {
    id: 'mcs-reengagement',
    name: 'Re-engagement',
    industries: [],
    messageType: 'reengagement',
    subject: 'Checking back about {{businessName}}',
    body: `{{greeting}}

It's been a little while since we last connected about cleaning service for {{businessName}}, so I wanted to check whether anything has changed.

If you need recurring service, additional coverage, or simply another quote for comparison, I'd be happy to take another look.

Is cleaning still on your radar?

Thanks,`,
  },
  {
    id: 'mcs-followup1',
    name: 'Follow-up 1',
    industries: [],
    messageType: 'followup1',
    subject: 'Re: Cleaning Services for {{businessName}}',
    body: `{{greeting}}

I wanted to follow up on my previous email and see if {{businessName}} has any current or upcoming cleaning needs.

If you're looking for service or would like an additional cleaning company to have on file, I'd be happy to provide an estimate.

Thank you,`,
  },
  {
    id: 'mcs-followup2',
    name: 'Follow-up 2',
    industries: [],
    messageType: 'followup2',
    subject: 'Re: Cleaning Services for {{businessName}}',
    body: `{{greeting}}

Just checking back one more time regarding cleaning services for {{businessName}}.

We currently have availability for additional commercial cleaning work{{#city}} around {{city}}{{/city}}, and I'd be happy to learn more about your facility if you need coverage.

Feel free to reach out anytime if something comes up.

Thank you,`,
  },
];

// --- Helpers ---

function createRng(seed = 1) {
  let s = Math.max(1, seed >>> 0);
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function choose(arr, rng) {
  if (!arr || arr.length === 0) return '';
  return arr[Math.floor(rng() * arr.length)];
}

function countWords(text = '') {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}

function cleanText(text) {
  // Preserve paragraph breaks, collapse other whitespace to a single space.
  return String(text || '')
    .split(/\n{2,}/)
    .map(p => p
      .replace(/\s+/g, ' ')
      .replace(/\s+([,;:.!?])/g, '$1')
      .replace(/([,;:.!?])\s*([,;:.!?])/g, '$1')
      .replace(/--+/g, '—')
      .replace(/\s+\u2014\s+/g, ' — ')
      .trim()
    )
    .filter(Boolean)
    .join('\n\n');
}

const TITLES = new Set([
  'mr', 'mrs', 'ms', 'miss', 'dr', 'doctor', 'pastor', 'rev', 'reverend', 'prof', 'professor', 'sir', 'madam'
]);

function extractFirstName(name) {
  if (!name) return '';
  const parts = name.trim().split(/\s+/);
  for (const part of parts) {
    const cleaned = part.replace(/[^a-zA-Z'-]/g, '');
    const lower = cleaned.toLowerCase();
    if (!cleaned || cleaned.length < 2) continue;
    if (NON_PERSON_NAMES.has(lower) || TITLES.has(lower)) continue;
    return capitalize(cleaned);
  }
  return '';
}

export function normalizeLead(lead = {}) {
  const contactName = lead.contact_name || lead.contactName || lead.contact || lead.primary_contact || '';
  const firstName = lead.firstName || extractFirstName(contactName);
  const city = lead.city || lead.state || '';
  return {
    id: lead.id || '',
    businessName: lead.business_name || lead.businessName || lead.name || '',
    contactName,
    firstName,
    title: lead.title || lead.contact_title || lead.position || '',
    industry: lead.industry || lead.category || lead.business_type || '',
    city,
    address: lead.address || lead.formatted_address || '',
    website: lead.website || '',
    types: Array.isArray(lead.types) ? lead.types : [],
    contacts: Array.isArray(lead.contacts) ? lead.contacts : [],
    source: lead.source || lead.lead_source || '',
  };
}

function detectIndustry(lead) {
  const haystack = [
    lead.industry || '',
    lead.category || '',
    lead.business_type || '',
    lead.businessName || lead.business_name || lead.name || '',
    Array.isArray(lead.types) ? lead.types.join(' ') : '',
    lead.address || '',
    lead.city || '',
  ].join(' ').toLowerCase();

  let bestMatch = 'general';
  let bestScore = 0;
  for (const [industry, keywords] of Object.entries(INDUSTRY_KEYWORDS)) {
    const score = keywords.reduce((sum, kw) => sum + (haystack.includes(kw) ? (kw.length / 2) : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      bestMatch = industry;
    }
  }
  return bestMatch;
}

function getIndustryLabel(industry) {
  const map = {
    property_management: 'property management companies',
    apartments: 'apartment properties',
    contractors: 'general contractors',
    construction: 'construction companies',
    dental: 'dental offices',
    medical: 'medical offices',
    office: 'offices',
    retail: 'retail spaces',
    automotive: 'dealership showrooms and service areas',
    industrial: 'warehouses and industrial facilities',
    fitness: 'fitness centers and training facilities',
    restaurant: 'restaurants and food-service spaces',
    financial: 'financial institutions and offices',
    education: 'schools and learning facilities',
    property_service: 'property service businesses',
    general: 'businesses',
  };
  return map[industry] || map.general;
}

function getServiceMention(industry, tone = 'conversational') {
  const map = {
    property_management: 'turnovers and common-area cleaning',
    apartments: 'unit turns and common-area cleaning',
    contractors: 'post-construction cleanup and final cleaning',
    construction: 'post-construction cleanup and punch-list cleaning',
    dental: 'office and restroom cleaning',
    medical: 'facility cleaning and common-area sanitizing',
    office: 'recurring office cleaning and break-room sanitizing',
    retail: 'recurring cleaning and customer-facing spaces',
    automotive: 'showroom, service-lane and customer-area cleaning',
    industrial: 'warehouse, production-area and office cleaning',
    fitness: 'locker-room, equipment-area and common-area cleaning',
    restaurant: 'dining-area, restroom and back-of-house cleaning support',
    financial: 'recurring office, lobby and customer-area cleaning',
    education: 'classroom, restroom and common-area cleaning',
    property_service: 'cleaning and facility maintenance',
    general: 'recurring commercial cleaning',
  };
  const value = map[industry] || map.general;
  if (tone === 'ultraShort') {
    return value.split(' and ')[0];
  }
  return value;
}

function getProjectMention(industry) {
  const map = {
    property_management: 'properties',
    apartments: 'properties',
    contractors: 'projects',
    construction: 'projects',
    dental: 'offices',
    medical: 'offices',
    office: 'spaces',
    retail: 'locations',
    automotive: 'facilities',
    industrial: 'facilities',
    fitness: 'facilities',
    restaurant: 'locations',
    financial: 'offices',
    education: 'facilities',
    property_service: 'properties',
    general: 'locations',
  };
  return map[industry] || map.general;
}

function getGreeting(lead, options, rng) {
  const { firstName } = lead;
  const { tone } = options;
  const withName = [];
  const withoutName = [];

  if (tone === 'conversational') {
    withName.push('Hey [NAME],', 'Hi [NAME],', 'Hey [NAME] —', 'Hi [NAME] —', 'Good morning [NAME],');
    withoutName.push('Hey there,', 'Hi there,', 'Hey,');
  } else if (tone === 'direct') {
    withName.push('[NAME] —', 'Quick question, [NAME] —', 'Hey [NAME],', '[NAME],');
    withoutName.push('Hi,', 'Hey,');
  } else if (tone === 'networking') {
    withName.push('Hey [NAME],', 'Hi [NAME],', '[NAME] —');
    withoutName.push('Hey,', 'Hi there,');
  } else if (tone === 'professional') {
    withName.push('Hi [NAME],', 'Hello [NAME],', 'Hi [NAME] —');
    withoutName.push('Hello,', 'Hi there,');
  } else if (tone === 'ultraShort') {
    withName.push('[NAME] —', 'Hey [NAME],');
    withoutName.push('Quick question —', 'Hi,');
  }

  const template = firstName ? choose(withName, rng) : choose(withoutName, rng);
  return template.replace('[NAME]', firstName || '');
}

function getReasonSentence(lead, industry, options, rng) {
  const { businessName, city } = lead;
  const label = getIndustryLabel(industry);
  const business = businessName || 'your business';
  const location = city || 'your area';
  const variations = [];
  if (businessName && city) {
    variations.push(`Came across ${business} while looking through ${label} around ${location}.`);
    variations.push(`Found ${business} while searching for ${label} in ${location}.`);
    variations.push(`Saw ${business} listed as one of the ${label} around ${location}.`);
    variations.push(`Came across ${business} while putting together a list of ${label} in ${location}.`);
  } else if (businessName) {
    variations.push(`Came across ${business} while researching ${label}.`);
    variations.push(`Saw ${business} listed as a ${label}.`);
  } else {
    variations.push(`I was looking through ${label} in ${location}.`);
  }
  if (options.angle === 'networking' || options.tone === 'networking') {
    if (businessName && city) {
      return `I've been trying to connect with more ${label} around ${location} and came across ${business}.`;
    }
    if (businessName) {
      return `I came across ${business} while looking for ${label}.`;
    }
    return `I've been trying to connect with more ${label} in ${location}.`;
  }
  return choose(variations, rng);
}

function getIntroSentence(options, rng) {
  const { senderName, senderBusiness, senderCity, clientBusiness } = options;
  const business = senderBusiness || '';
  const city = senderCity || '';
  const name = senderName || '';
  const client = clientBusiness || '';

  if (client) {
    if (name) {
      return choose([
        `I'm ${name} — I'm reaching out on behalf of ${client}.`,
        `I work with ${client} — ${name} here.`,
        `I'm ${name}, and I work with ${client}.`,
      ], rng);
    }
    return `I'm reaching out on behalf of ${client}.`;
  }

  if (business && city) {
    if (name) {
      return choose([
        `I'm ${name} — I run ${business} here in ${city}.`,
        `I'm ${name}, owner of ${business} in ${city}.`,
        `I'm ${name} with ${business} in ${city}.`,
      ], rng);
    }
    return choose([
      `I run ${business} here in ${city}.`,
      `I own ${business} in ${city}.`,
      `I'm with ${business} here in ${city}.`,
    ], rng);
  }

  if (business) {
    if (name) return `I'm ${name} — I run ${business}.`;
    return `I run ${business}.`;
  }

  if (name) return `I'm ${name}.`;
  return 'I run a local cleaning company.';
}

function getRelevanceSentence(lead, industry, options, rng) {
  const { businessName, city } = lead;
  const { tone, clientBusiness } = options;
  const service = getServiceMention(industry, tone);
  const label = getIndustryLabel(industry);
  const business = businessName || 'businesses like this';
  const location = city ? ` in the ${city} area` : '';

  if (options.angle === 'networking') {
    return choose([
      `I've been trying to meet more people in ${label}${location}.`,
      `I'm trying to connect with more local ${label}${location}.`,
    ], rng);
  }

  if (clientBusiness) {
    return choose([
      `${clientBusiness} handles ${service} for ${label}${location}.`,
      `We help ${label} with ${service}${location}.`,
      `${clientBusiness} works with ${label} on ${service}${location}.`,
    ], rng);
  }

  const variations = [
    `I help ${label} with ${service}${location}.`,
    `We handle ${service} for ${label}${location}.`,
    `My company works with ${label} that need ${service}${location}.`,
    `We work with ${label} like ${business} on ${service}${location}.`,
  ];

  if (tone === 'direct') return choose(variations.slice(0, 2), rng);
  if (tone === 'ultraShort') return `We handle ${service} for ${label}.`;
  return choose(variations, rng);
}

function getCTA(lead, industry, angle, options, rng) {
  const project = getProjectMention(industry);
  const service = getServiceMention(industry, options.tone);
  const { firstName, businessName } = lead;

  const whoHandlesThis = [
    `Quick question — who handles cleaning vendors for your ${project}, or would that be someone else?`,
    `Do you handle cleaning vendors there, or is that someone else on your team?`,
    `Who would be the best person to talk with about cleaning vendors?`,
    `Who handles vendor relationships there?`,
    `Would that fall under you, or does someone else handle cleaning vendors?`,
  ];

  const localIntro = [
    `Do you guys handle cleaning internally or use an outside company?`,
    `Do you keep cleaning in-house, or is that outsourced?`,
    `Are you using an outside cleaning company, or keeping it internal?`,
    `Is cleaning handled in-house at ${businessName || 'your place'}, or do you use a vendor?`,
  ];

  const specificService = [
    `Do you ever bring in outside help for ${service}, or is that handled in-house?`,
    `Do you ever outsource ${service}, or is that kept in-house?`,
    `Do you use an outside company for ${service}, or does your crew handle it?`,
    `Is that something you ever bring in a vendor for?`,
  ];

  const contractor = [
    `Do you normally use your own crew for final cleaning, or do you subcontract that out?`,
    `For final cleans, do you handle that in-house or bring in a sub?`,
    `Do you subcontract post-construction cleaning, or does your crew handle it?`,
    `Who handles the final clean before handover — your crew or a subcontractor?`,
  ];

  const networking = [
    `What type of ${project} do you mainly work with?`,
    `What kind of ${project} do you focus on?`,
    `What does your typical ${project} look like?`,
  ];

  const map = { whoHandlesThis, localIntro, specificService, contractor, networking };
  const list = map[angle] || whoHandlesThis;
  return choose(list, rng);
}

function getSignoff(options, rng) {
  const { senderName, tone } = options;
  if (!senderName) return '';
  const map = {
    conversational: ['Thanks,', 'Thanks,', 'Talk soon,'],
    direct: ['Thanks,', '-'],
    networking: ['Thanks,', 'Appreciate it,'],
    professional: ['Best,', 'Best regards,', 'Sincerely,'],
    ultraShort: ['Thanks,', '-'],
  };
  const closer = choose(map[tone] || map.conversational, rng);
  if (closer === '-') return `— ${senderName}.`;
  return `${closer} ${senderName}.`;
}

function buildBody(lead, options, rng) {
  const { messageType } = options;

  if (messageType === 'followup1') {
    const first = lead.firstName ? `Hey ${lead.firstName},` : 'Hey,';
    const cta = getCTA(lead, detectIndustry(lead), options.angle || 'whoHandlesThis', options, rng);
    return `${first}\n\nJust bringing this back up in case it got buried.\n\n${cta}`;
  }

  if (messageType === 'followup2') {
    const first = lead.firstName ? `Hey ${lead.firstName},` : 'Hey,';
    const service = getServiceMention(detectIndustry(lead), options.tone);
    const cta = getCTA(lead, detectIndustry(lead), options.angle || 'specificService', options, rng);
    return `${first}\n\nOne other reason I reached out — we also handle ${service}.\n\n${cta}`;
  }

  if (messageType === 'followup3') {
    const first = lead.firstName ? `Hey ${lead.firstName},` : 'Hey,';
    const service = getServiceMention(detectIndustry(lead), options.tone);
    const sig = getSignoff(options, rng);
    return `${first}\n\nI'll leave you alone after this one. If you ever need ${service}, I'm happy to be a backup.\n\n${sig || 'Appreciate you.'}`;
  }

  if (messageType === 'linkedin') {
    const greeting = getGreeting(lead, options, rng);
    const intro = getIntroSentence(options, rng);
    const cta = getCTA(lead, detectIndustry(lead), options.angle || 'whoHandlesThis', options, rng);
    return `${greeting} ${intro} ${cta}`;
  }

  const greeting = getGreeting(lead, options, rng);
  const reason = (lead.businessName || lead.city) ? getReasonSentence(lead, detectIndustry(lead), options, rng) : '';
  const intro = getIntroSentence(options, rng);
  const relevance = getRelevanceSentence(lead, detectIndustry(lead), options, rng);
  const cta = getCTA(lead, detectIndustry(lead), options.angle || 'whoHandlesThis', options, rng);
  const signoff = getSignoff(options, rng);

  const parts = [greeting];
  if (reason) parts.push(reason);
  parts.push(intro);
  parts.push(relevance);
  parts.push(cta);
  if (signoff) parts.push(signoff);

  let body = parts.join('\n\n');
  body = cleanText(body);

  const maxWords = options.maxWords || (options.tone === 'ultraShort' ? 50 : 90);
  if (countWords(body) > maxWords) {
    // Drop the reason sentence and possibly the relevance detail for a shorter version
    const shortParts = [greeting, intro, relevance, cta];
    if (signoff) shortParts.push(signoff);
    body = cleanText(shortParts.join('\n\n'));
  }

  return body;
}

function getTemplateForMessage(messageType, industry) {
  if (messageType === 'linkedin') {
    return EMAIL_TEMPLATES.find(t => t.id === 'mcs-universal') || EMAIL_TEMPLATES[0];
  }
  const exact = EMAIL_TEMPLATES.find(t => t.messageType === messageType && t.industries.length === 0);
  if (exact) return exact;
  if (messageType === 'followup1') {
    return EMAIL_TEMPLATES.find(t => t.messageType === 'followup1') || EMAIL_TEMPLATES[0];
  }
  if (messageType === 'followup2' || messageType === 'followup3') {
    return EMAIL_TEMPLATES.find(t => t.messageType === messageType) || EMAIL_TEMPLATES.find(t => t.messageType === 'followup2') || EMAIL_TEMPLATES[0];
  }
  const initial = EMAIL_TEMPLATES.find(t => t.messageType === 'initial' && t.industries.includes(industry));
  return initial || EMAIL_TEMPLATES.find(t => t.id === 'mcs-universal') || EMAIL_TEMPLATES[0];
}

function fillTemplate(template, lead, options = {}) {
  const firstName = lead.firstName || '';
  const businessName = lead.businessName || 'your business';
  const city = lead.city || '';
  const greeting = firstName ? `Hi ${firstName},` : 'Hello,';

  let subject = (template.subject || '')
    .replace(/{{businessName}}/g, businessName);

  let body = template.body || '';

  // Resolve conditional city blocks
  if (city) {
    body = body.replace(/{{#city}}(.*?){{\/city}}/gs, '$1');
    body = body.replace(/{{city}}/g, city);
  } else {
    body = body.replace(/{{#city}}(.*?){{\/city}}/gs, '');
    body = body.replace(/{{city}}/g, '');
  }

  body = body
    .replace(/{{greeting}}/g, greeting)
    .replace(/{{firstName}}/g, firstName)
    .replace(/{{businessName}}/g, businessName)
    .replace(/{{senderName}}/g, options.senderName || 'James')
    .replace(/{{senderFirstName}}/g, options.senderFirstName || String(options.senderName || 'James').split(/\s+/)[0] || 'James')
    .replace(/{{senderBusiness}}/g, options.senderBusiness || 'Minor Cleaning Service')
    .replace(/{{senderBusinessLegal}}/g, options.senderBusinessLegal || options.senderBusiness || 'Minor Cleaning Service LLC')
    .replace(/{{senderTitle}}/g, options.senderTitle || 'Owner')
    .replace(/{{senderCity}}/g, options.senderCity || city || '')
    .replace(/{{industryLabel}}/g, getIndustryLabel(detectIndustry(lead)))
    .replace(/{{serviceMention}}/g, getServiceMention(detectIndustry(lead), options.tone))
    .replace(/{{projectMention}}/g, getProjectMention(detectIndustry(lead)));

  if (options.senderCity) {
    body = body.replace(/{{ifSenderCity}}(.*?){{\/ifSenderCity}}/gs, '$1');
  } else {
    body = body.replace(/{{ifSenderCity}}(.*?){{\/ifSenderCity}}/gs, '');
  }

  // Remove any unresolved placeholder so it never reaches a recipient
  body = body.replace(/\{\{[^}]+\}\}/g, '');
  subject = subject.replace(/\{\{[^}]+\}\}/g, '');

  subject = cleanText(subject);

  // Preserve single newlines for bullet lists and signature lines, while
  // cleaning up extra whitespace around punctuation and paragraph breaks.
  body = body
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/^\s+|\s+$/g, ''))
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,;:.!?])/g, '$1')
    .replace(/([,;:.!?])\s*([,;:.!?])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/--+/g, '—')
    .replace(/\s+\u2014\s+/g, ' — ')
    .trim();

  // Ensure the body ends with the signature block, not a stray period
  if (body && !/[.!?\s]$/.test(body.slice(-1)) && !/[a-zA-Z]$/.test(body.slice(-1))) {
    // intentionally leave as-is; trailing punctuation was already stripped if not present
  }

  return { subject, body };
}

export function generateMessage(leadInput, rawOptions = {}) {
  const lead = normalizeLead(leadInput);
  const options = {
    tone: 'professional',
    angle: 'specificService',
    messageType: 'initial',
    senderName: 'James',
    senderBusiness: 'Minor Cleaning Service',
    senderCity: lead.city || '',
    clientBusiness: '',
    ...rawOptions,
  };

  const industry = detectIndustry(leadInput);
  const template = getTemplateForMessage(options.messageType || 'initial', industry);
  let { subject, body } = fillTemplate(template, lead, options);

  if (options.messageType === 'linkedin') {
    subject = '';
    if (countWords(body) > 50) {
      body = trimToWordCount(body, 50);
    }
  } else {
    const legalBusiness = options.senderBusinessLegal || options.senderBusiness || 'Minor Cleaning Service LLC';
    const signature = String(options.signature || [
      options.senderName || 'James Minor',
      `${options.senderTitle || 'Owner'} | ${legalBusiness}`,
      options.senderPhone || '',
      options.senderWebsite || '',
    ].filter(Boolean).join('\n')).trim();
    const footer = complianceFooterLines({
      companyName: legalBusiness,
      postalAddress: options.postalAddress,
      optOutText: options.optOutText || 'If you would rather not receive occasional cleaning service emails, reply "no thanks" and I will remove you.',
    });
    const bodyParts = [body.trim()];
    if (signature && !body.includes(signature)) bodyParts.push(signature);
    bodyParts.push(footer.join('\n'));
    body = bodyParts.filter(Boolean).join('\n\n');
  }

  return {
    subject,
    body,
    meta: {
      tone: options.tone,
      angle: options.angle,
      messageType: options.messageType || 'initial',
      industry: template.id,
      wordCount: countWords(body),
      issues: [],
    },
  };
}

function getSafeFallbackMessage(lead, options) {
  const { clientBusiness, senderName, senderBusiness, senderCity } = options;
  const intro = clientBusiness
    ? `I'm ${senderName || 'a rep'} reaching out on behalf of ${clientBusiness}.`
    : senderBusiness
      ? `I'm ${senderName || ''} with ${senderBusiness}${senderCity ? ` in ${senderCity}` : ''}.`
      : `I run a local cleaning company${senderCity ? ` in ${senderCity}` : ''}.`;
  return `Hi,\n\n${intro} I wanted to introduce myself and see if you use an outside cleaning company.\n\nWho would be the best person to speak with?`;
}

export function generateSubject(lead, rawOptions, rng) {
  const leadNorm = normalizeLead(lead);
  const options = { tone: 'conversational', angle: 'whoHandlesThis', messageType: 'initial', ...rawOptions };
  if (options.messageType === 'linkedin') return '';
  const industry = detectIndustry(leadNorm);
  const { businessName, city } = leadNorm;
  const r = rng || createRng(options.variation || 1);
  const map = {
    whoHandlesThis: ['Who handles this?', 'Quick question', 'Cleaning vendors'],
    localIntro: ['Cleaning question', 'Quick question', 'Local cleaning company'],
    specificService: [getServiceMention(industry, options.tone), `${capitalizeWord(businessName) || 'Your business'} cleaning`],
    contractor: ['Post-construction cleaning', 'Final clean question', 'Contractor cleaning'],
    networking: ['Quick question', 'Networking'],
  };

  if (options.messageType === 'followup1') return 'Following up';
  if (options.messageType === 'followup2') return 'One other thing';
  if (options.messageType === 'followup3') return 'Last note';

  const angleSubjects = map[options.angle] || map.whoHandlesThis;
  let subject = choose(angleSubjects, r);

  // Sometimes include the business or city for personalization
  if (businessName && r() > 0.6) {
    subject = `Question about ${businessName}`;
  } else if (city && r() > 0.75) {
    subject = `${city} cleaning`;
  }

  if (options.tone === 'direct') subject = `Quick question${businessName ? ` — ${businessName}` : ''}`;
  if (options.tone === 'professional' && businessName) subject = `Cleaning question for ${businessName}`;

  return cleanText(subject);
}

function capitalizeWord(word) {
  if (!word) return '';
  return word.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export function generateLinkedIn(leadInput, rawOptions = {}) {
  return generateMessage(leadInput, { ...rawOptions, messageType: 'linkedin' });
}

export function generateFollowUp(leadInput, followUpNumber, rawOptions = {}) {
  const messageType = followUpNumber === 1 ? 'followup1' : followUpNumber === 2 ? 'followup2' : 'followup3';
  return generateMessage(leadInput, { ...rawOptions, messageType });
}

export function regenerate(lead, options) {
  return generateMessage(lead, { ...options, variation: Math.floor(Math.random() * 100000) });
}

export function shorten(lead, options) {
  return generateMessage(lead, { ...options, tone: 'ultraShort' });
}

export function makeMorePersonal(lead, options) {
  return generateMessage(lead, { ...options, forcePersonal: true, variation: (options.variation || 0) + 1 });
}

export function changeCTA(lead, options) {
  // Keep the same tone and angle but change the CTA variation by rotating the seed
  return generateMessage(lead, { ...options, variation: (options.variation || 0) + 1 });
}

export function changeAngle(lead, options) {
  const currentIndex = ANGLES.indexOf(options.angle) || 0;
  const nextAngle = ANGLES[(currentIndex + 1) % ANGLES.length];
  return generateMessage(lead, { ...options, angle: nextAngle, variation: (options.variation || 0) + 1 });
}

// --- Quality Check ---

export function qualityCheck(text, options = {}) {
  let cleaned = String(text || '');
  const issues = [];
  const maxWords = options.maxWords || 90;
  const isSubject = options.isSubject || false;

  // Normalize whitespace while preserving paragraph breaks
  cleaned = cleanText(cleaned);

  // Fix obvious double punctuation and bad spacing
  cleaned = cleaned.replace(/\s+([,;:.!?])/g, '$1');
  cleaned = cleaned.replace(/([.!?])\s*([.!?])+/g, '$1');

  // Capitalize first character
  if (cleaned && /^[a-z]/.test(cleaned)) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  // Ensure trailing punctuation
  if (!isSubject) {
    const lastChar = cleaned.slice(-1);
    if (!/[.!?]/.test(lastChar)) {
      cleaned += '.';
      issues.push({ type: 'punctuation', message: 'Added trailing punctuation.' });
    }
  }

  // Leftover placeholders
  const placeholderMatch = cleaned.match(/\{\w+\}|\[[\w\s]+\]/g);
  if (placeholderMatch) {
    issues.push({ type: 'placeholder', message: `Leftover placeholders found: ${placeholderMatch.join(', ')}` });
    placeholderMatch.forEach(p => {
      cleaned = cleaned.replace(p, '');
    });
    cleaned = cleanText(cleaned);
  }

  // Banned phrases
  BANNED_PHRASES.forEach(phrase => {
    const regex = new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    if (regex.test(cleaned)) {
      issues.push({ type: 'banned-phrase', message: `Removed banned phrase: ${phrase}` });
      cleaned = cleaned.replace(regex, '');
    }
  });
  cleaned = cleanText(cleaned);

  // Fake claim patterns
  FAKE_CLAIM_PATTERNS.forEach(pattern => {
    if (pattern.test(cleaned)) {
      issues.push({ type: 'fake-claim', message: `Unverified claim detected: ${cleaned.match(pattern)[0]}` });
      cleaned = cleaned.replace(pattern, '');
    }
  });
  cleaned = cleanText(cleaned);

  // Common misspellings
  Object.entries(COMMON_MISSPELLINGS).forEach(([misspelled, correct]) => {
    const regex = new RegExp(`\\b${misspelled}\\b`, 'gi');
    if (regex.test(cleaned)) {
      issues.push({ type: 'spelling', message: `Corrected ${misspelled} -> ${correct}` });
      cleaned = cleaned.replace(regex, correct);
    }
  });

  // Cap business/person names if they appear in lowercase at start of sentence? Preserve existing case otherwise
  cleaned = cleaned.replace(/\bi\b/g, 'I');

  // Length check
  const words = countWords(cleaned);
  if (words > maxWords) {
    issues.push({ type: 'length', message: `Message too long (${words} words). Target ${maxWords}.` });
  }

  // CTA should usually be a question for initial/followup1/followup2
  if (!isSubject && !options.messageType?.includes('followup3')) {
    const hasQuestion = /[.!?]\s+[^.!?]*\?/.test(cleaned) || cleaned.trim().endsWith('?') || cleaned.includes('?');
    if (!hasQuestion) {
      issues.push({ type: 'cta', message: 'CTA is not a question.' });
    }
  }

  // Repeated words
  cleaned = cleaned.replace(/\b(\w+)\s+\1\b/gi, '$1');

  cleaned = cleanText(cleaned);

  return { cleaned, issues };
}

function trimToWordCount(text, maxWords) {
  const sentences = text.split(/([.!?])\s+/).filter(Boolean);
  let out = '';
  let words = 0;
  for (let i = 0; i < sentences.length; i += 2) {
    const sentence = sentences[i] + (sentences[i + 1] || '');
    const w = countWords(sentence);
    if (words + w > maxWords && out) break;
    out += sentence + ' ';
    words += w;
    if (words >= maxWords) break;
  }
  return cleanText(out);
}

// --- Presets for the existing template dropdowns ---

export function getMessagePresets() {
  return [
    { id: 'mcs-propertyManagement', name: 'Property Management', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'mcs-apartments', name: 'Apartments / Multifamily', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'mcs-construction', name: 'General Contractors / Construction', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'mcs-professionalOffice', name: 'Professional Offices', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'mcs-dentalMedical', name: 'Dental / Medical', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'mcs-retailShowroom', name: 'Retail / Showroom / Dealership', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'mcs-church', name: 'Churches / Religious Facilities', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'mcs-universal', name: 'Universal Fallback', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'mcs-shortDirect', name: 'Short Direct Outreach', isPreset: true, tone: 'direct', angle: 'whoHandlesThis', messageType: 'shortDirect', subject: '', body: '' },
    { id: 'mcs-walkthroughInvite', name: 'Walkthrough / Quote Invitation', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'walkthroughInvite', subject: '', body: '' },
    { id: 'mcs-backupOffer', name: 'Backup Cleaning Company Offer', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'backupOffer', subject: '', body: '' },
    { id: 'mcs-followup1', name: 'Follow-up 1', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'followup1', subject: '', body: '' },
    { id: 'mcs-followup2', name: 'Follow-up 2', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'followup2', subject: '', body: '' },
    { id: 'mcs-followup3', name: 'Final Check-in', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'followup3', subject: '', body: '' },
    { id: 'mcs-interestedResponse', name: 'Interested Prospect Response', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'interestedResponse', subject: '', body: '' },
    { id: 'mcs-walkthroughConfirmation', name: 'Walkthrough Confirmation', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'walkthroughConfirmation', subject: '', body: '' },
    { id: 'mcs-proposalFollowup', name: 'Proposal Follow-up', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'proposalFollowup', subject: '', body: '' },
    { id: 'mcs-reengagement', name: 'Re-engagement', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'reengagement', subject: '', body: '' },
  ];
}

// Default export for convenience
const messageGenerator = {
  generateMessage,
  generateSubject,
  generateLinkedIn,
  generateFollowUp,
  regenerate,
  shorten,
  makeMorePersonal,
  changeCTA,
  changeAngle,
  qualityCheck,
  getMessagePresets,
  normalizeLead,
};

export default messageGenerator;
