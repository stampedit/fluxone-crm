// Human-first outreach message generator for FluxOne
// No external AI/LLM is used. Messages are assembled from verified lead data and
// human-written, industry-aware fragments, then passed through a quality check.

const TONES = ['conversational', 'direct', 'networking', 'professional', 'ultraShort'];
const ANGLES = ['whoHandlesThis', 'localIntro', 'specificService', 'contractor', 'networking'];
const MESSAGE_TYPES = ['initial', 'followup1', 'followup2', 'followup3', 'linkedin'];

const INDUSTRY_KEYWORDS = {
  property_management: ['property management', 'property manager', 'real estate', 'realtor', 'realty', 'property group', 'apartment management', 'leasing', 'residential property management'],
  apartments: ['apartment', 'apartments', 'multifamily', 'multi-family', 'condo', 'condominium', 'apartment building', 'apartment complex', 'residential complex', 'student housing'],
  contractors: ['general contractor', 'contractor', 'remodeling', 'renovation', 'builder', 'home builder', 'custom home', 'remodeler', 'roofing contractor'],
  construction: ['construction', 'construction company', 'commercial construction', 'general construction', 'construction services', 'site work', 'builder'],
  dental: ['dental', 'dentist', 'dentistry', 'orthodontist', 'oral surgeon', 'dental office', 'dental clinic'],
  medical: ['medical', 'doctor', 'clinic', 'health', 'physician', 'urgent care', 'medical office', 'healthcare', 'primary care'],
  office: ['office', 'law firm', 'attorney', 'accounting', 'cpa', 'consulting', 'financial', 'insurance', 'professional', 'legal services', 'marketing agency', 'technology'],
  retail: ['retail', 'store', 'shop', 'restaurant', 'cafe', 'salon', 'gym', 'fitness', 'boutique', 'supermarket', 'grocery', 'mall', 'coffee shop', 'bar', 'spa'],
  property_service: ['property service', 'facility', 'facilities', 'maintenance', 'janitorial', 'cleaning service', 'property care', 'management company', 'building maintenance'],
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

function extractFirstName(name) {
  if (!name) return '';
  const cleaned = name.trim().split(/\s+/)[0].replace(/[^a-zA-Z'-]/g, '');
  const lower = cleaned.toLowerCase();
  if (!cleaned || NON_PERSON_NAMES.has(lower) || lower.length < 2) return '';
  return capitalize(cleaned);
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

export function generateMessage(leadInput, rawOptions = {}) {
  const lead = normalizeLead(leadInput);
  const options = {
    tone: 'conversational',
    angle: 'whoHandlesThis',
    messageType: 'initial',
    senderName: '',
    senderBusiness: '',
    senderCity: lead.city || '',
    clientBusiness: '',
    variation: Math.floor(Math.random() * 100000),
    ...rawOptions,
  };

  if (!options.senderCity && lead.city) options.senderCity = lead.city;

  const rng = createRng(options.variation);

  let body = buildBody(lead, options, rng);
  let subject = generateSubject(lead, options, rng);

  const { cleaned: cleanedBody, issues: bodyIssues } = qualityCheck(body, { ...options, maxWords: options.tone === 'ultraShort' ? 50 : 90 });
  const { cleaned: cleanedSubject, issues: subjectIssues } = qualityCheck(subject, { ...options, isSubject: true, maxWords: 10 });

  body = cleanedBody;
  subject = cleanedSubject;

  // If quality check found a leftover placeholder or fake claim, fall back to a safe generic message
  const hasCriticalIssue = [...bodyIssues, ...subjectIssues].some(i => i.type === 'placeholder' || i.type === 'fake-claim');
  if (hasCriticalIssue) {
    body = getSafeFallbackMessage(lead, options);
    subject = 'Quick question';
  }

  // Final word-count guard
  const maxWords = options.messageType === 'linkedin' ? 50 : (options.tone === 'ultraShort' ? 50 : 90);
  if (countWords(body) > maxWords) {
    body = trimToWordCount(body, maxWords);
  }

  return {
    subject,
    body,
    meta: {
      tone: options.tone,
      angle: options.angle,
      messageType: options.messageType,
      industry: detectIndustry(lead),
      wordCount: countWords(body),
      issues: [...bodyIssues, ...subjectIssues],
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
    { id: 'preset-conversational-who', name: 'Conversational — Who handles this?', isPreset: true, tone: 'conversational', angle: 'whoHandlesThis', messageType: 'initial', subject: '', body: '' },
    { id: 'preset-direct-contractor', name: 'Direct — Contractor', isPreset: true, tone: 'direct', angle: 'contractor', messageType: 'initial', subject: '', body: '' },
    { id: 'preset-networking', name: 'Networking — Local intro', isPreset: true, tone: 'networking', angle: 'localIntro', messageType: 'initial', subject: '', body: '' },
    { id: 'preset-professional-specific', name: 'Professional — Specific service', isPreset: true, tone: 'professional', angle: 'specificService', messageType: 'initial', subject: '', body: '' },
    { id: 'preset-ultraShort', name: 'Ultra Short', isPreset: true, tone: 'ultraShort', angle: 'whoHandlesThis', messageType: 'initial', subject: '', body: '' },
    { id: 'preset-followup1', name: 'Follow-up 1', isPreset: true, tone: 'conversational', angle: 'whoHandlesThis', messageType: 'followup1', subject: '', body: '' },
    { id: 'preset-followup2', name: 'Follow-up 2', isPreset: true, tone: 'conversational', angle: 'specificService', messageType: 'followup2', subject: '', body: '' },
    { id: 'preset-followup3', name: 'Follow-up 3', isPreset: true, tone: 'conversational', angle: 'networking', messageType: 'followup3', subject: '', body: '' },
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
