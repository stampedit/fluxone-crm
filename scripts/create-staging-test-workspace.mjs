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
const workspaceName = 'FluxOne Staging Test Workspace';
const email = process.env.STAGING_TEST_EMAIL.toLowerCase();

let { data: account, error: accountLookupError } = await supabase
  .from('accounts')
  .select()
  .eq('name', workspaceName)
  .order('created_at', { ascending: true })
  .limit(1)
  .maybeSingle();
if (accountLookupError) throw accountLookupError;
if (!account) {
  const insertedAccount = await supabase
    .from('accounts')
    .insert({ name: workspaceName })
    .select()
    .single();
  if (insertedAccount.error) throw insertedAccount.error;
  account = insertedAccount.data;
}

let user = null;
const existingUsers = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
if (existingUsers.error) throw existingUsers.error;
user = existingUsers.data.users.find((item) => item.email?.toLowerCase() === email) || null;
if (!user) {
  const createdUser = await supabase.auth.admin.createUser({
    email,
    password: process.env.STAGING_TEST_PASSWORD,
    email_confirm: true,
  });
  if (createdUser.error) throw createdUser.error;
  user = createdUser.data.user;
}

const { error: memberError } = await supabase
  .from('account_members')
  .upsert({ account_id: account.id, user_id: user.id, role: 'admin', status: 'active', source: 'owner_confirmed' }, { onConflict: 'account_id,user_id' });
if (memberError) throw memberError;

const { data: existingLead, error: leadLookupError } = await supabase
  .from('leads')
  .select('id')
  .eq('account_id', account.id)
  .eq('lead_source', 'synthetic_test')
  .ilike('email', email)
  .limit(1)
  .maybeSingle();
if (leadLookupError) throw leadLookupError;
if (!existingLead) {
  const { error: leadError } = await supabase
    .from('leads')
    .insert({
      account_id: account.id,
      business_name: 'Synthetic Sioux Falls Property Group',
      category: 'property management',
      city: 'Sioux Falls',
      state: 'SD',
      email,
      lead_source: 'synthetic_test',
      notes: 'Synthetic staging record. Do not use for real outreach.',
    });
  if (leadError) throw leadError;
}

console.log(JSON.stringify({
  accountId: account.id,
  userId: user.id,
  email,
  workspace: account.name,
  syntheticLeadCreated: !existingLead,
}, null, 2));
