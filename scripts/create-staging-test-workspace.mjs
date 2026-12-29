import { createClient } from '@supabase/supabase-js';

const required = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'STAGING_TEST_EMAIL',
  'STAGING_TEST_PASSWORD',
  'CONFIRM_STAGING_PROJECT_REF',
  'STAGING_ENVIRONMENT_CONFIRMATION',
];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}
if (process.env.STAGING_ENVIRONMENT_CONFIRMATION !== 'nonproduction') {
  console.error('Refusing to create a test workspace without STAGING_ENVIRONMENT_CONFIRMATION=nonproduction.');
  process.exit(1);
}
const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname;
const projectRef = host.split('.')[0];
if (projectRef !== process.env.CONFIRM_STAGING_PROJECT_REF) {
  console.error(`Refusing to continue: confirmation ${process.env.CONFIRM_STAGING_PROJECT_REF} does not match project ref ${projectRef}.`);
  process.exit(1);
}

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: account, error: accountError } = await supabase
  .from('accounts')
  .insert({ name: 'FluxOne Staging Test Workspace' })
  .select()
  .single();
if (accountError) throw accountError;

const { data: userResult, error: userError } = await supabase.auth.admin.createUser({
  email: process.env.STAGING_TEST_EMAIL.toLowerCase(),
  password: process.env.STAGING_TEST_PASSWORD,
  email_confirm: true,
});
if (userError) throw userError;

const { error: memberError } = await supabase
  .from('account_members')
  .insert({ account_id: account.id, user_id: userResult.user.id, role: 'admin' });
if (memberError) throw memberError;

const { error: leadError } = await supabase
  .from('leads')
  .insert({
    account_id: account.id,
    business_name: 'Synthetic Sioux Falls Property Group',
    category: 'property management',
    city: 'Sioux Falls',
    state: 'SD',
    email: process.env.STAGING_TEST_EMAIL.toLowerCase(),
    lead_source: 'synthetic_test',
    notes: 'Synthetic staging record. Do not use for real outreach.',
  });
if (leadError) throw leadError;

console.log(JSON.stringify({
  accountId: account.id,
  userId: userResult.user.id,
  email: process.env.STAGING_TEST_EMAIL.toLowerCase(),
  workspace: account.name,
  syntheticLeadCreated: true,
}, null, 2));
