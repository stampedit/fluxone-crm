import { getServiceSupabase } from '@/lib/server/microsoftGraph';

export const DEFAULT_SENDER_IDENTITY = {
  display_name: 'James Minor',
  job_title: 'Owner',
  company_name: 'Minor Cleaning Service LLC',
  business_email: 'contact@minorcleaningservices.com',
  reply_to_email: 'contact@minorcleaningservices.com',
  business_phone: '(605) 940-8363',
  website: 'minorcleaningservices.com',
  mailing_address: '',
  email_signature: '',
  opt_out_text: 'If you would rather not receive occasional cleaning service emails, reply "no thanks" and I will remove you.',
};

const clean = (value, fallback = '') => String(value ?? fallback).trim();

export function normalizeSenderIdentity(row = {}) {
  const merged = { ...DEFAULT_SENDER_IDENTITY, ...(row || {}) };
  return {
    display_name: clean(merged.display_name, DEFAULT_SENDER_IDENTITY.display_name).slice(0, 120),
    first_name: clean(merged.display_name, DEFAULT_SENDER_IDENTITY.display_name).split(/\s+/)[0] || 'James',
    job_title: clean(merged.job_title, DEFAULT_SENDER_IDENTITY.job_title).slice(0, 100),
    company_name: clean(merged.company_name, DEFAULT_SENDER_IDENTITY.company_name).slice(0, 160),
    business_email: clean(merged.business_email, DEFAULT_SENDER_IDENTITY.business_email).toLowerCase().slice(0, 254),
    reply_to_email: clean(merged.reply_to_email || merged.business_email, DEFAULT_SENDER_IDENTITY.reply_to_email).toLowerCase().slice(0, 254),
    business_phone: clean(merged.business_phone, DEFAULT_SENDER_IDENTITY.business_phone).slice(0, 80),
    website: clean(merged.website, DEFAULT_SENDER_IDENTITY.website).replace(/^https?:\/\//i, '').replace(/\/$/, '').slice(0, 160),
    mailing_address: clean(merged.mailing_address).slice(0, 500),
    email_signature: clean(merged.email_signature).slice(0, 2000),
    opt_out_text: clean(merged.opt_out_text, DEFAULT_SENDER_IDENTITY.opt_out_text).slice(0, 1000),
  };
}

export function senderSignature(identityInput = {}) {
  const identity = normalizeSenderIdentity(identityInput);
  if (identity.email_signature) return identity.email_signature;
  return [
    identity.display_name,
    `${identity.job_title} | ${identity.company_name}`,
    identity.business_phone,
    identity.website,
  ].filter(Boolean).join('\n');
}

export function senderMessageOptions(identityInput = {}, { postalAddress } = {}) {
  const identity = normalizeSenderIdentity(identityInput);
  return {
    senderName: identity.display_name,
    senderFirstName: identity.first_name,
    senderTitle: identity.job_title,
    senderBusiness: identity.company_name.replace(/\s+LLC$/i, ''),
    senderBusinessLegal: identity.company_name,
    senderPhone: identity.business_phone,
    senderWebsite: identity.website,
    signature: senderSignature(identity),
    postalAddress: postalAddress ?? identity.mailing_address,
    optOutText: identity.opt_out_text,
  };
}

export async function getWorkspaceSenderIdentity(accountId) {
  const { data, error } = await getServiceSupabase()
    .from('workspace_settings')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  return normalizeSenderIdentity(data || {});
}

export function validateSenderIdentityPatch(input = {}) {
  const allowed = [
    'display_name', 'job_title', 'company_name', 'business_email', 'reply_to_email',
    'business_phone', 'website', 'mailing_address', 'email_signature', 'opt_out_text',
  ];
  const patch = {};
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(input, key)) patch[key] = String(input[key] ?? '').trim();
  }
  const emailPattern = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
  if (patch.business_email && !emailPattern.test(patch.business_email)) throw new Error('Business email is invalid.');
  if (patch.reply_to_email && !emailPattern.test(patch.reply_to_email)) throw new Error('Reply-to email is invalid.');
  if (patch.display_name !== undefined && !patch.display_name) throw new Error('Display name is required.');
  if (patch.company_name !== undefined && !patch.company_name) throw new Error('Company name is required.');
  if (patch.opt_out_text !== undefined && patch.opt_out_text.length < 20) throw new Error('Opt-out language must clearly explain how a recipient can decline future email.');
  return patch;
}
