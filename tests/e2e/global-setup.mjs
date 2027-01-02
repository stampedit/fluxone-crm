import { admin, createAccount, createUser } from '../helpers/supabase.mjs';
import { localSupabaseEnv } from '../helpers/localEnv.mjs';

export default async function globalSetup() {
  Object.assign(process.env, localSupabaseEnv());
  const account = await createAccount('FluxOne E2E');
  const user = await createUser({ accountId: account.id, role: 'admin' });
  const lead = await admin().from('leads').insert({
    account_id: account.id,
    business_name: 'E2E Prospect',
    contact_name: 'Facilities Manager',
    email: 'prospect@example.test',
    status: 'new',
  });
  if (lead.error) throw lead.error;
  process.env.FLUXONE_E2E_EMAIL = user.email;
  process.env.FLUXONE_E2E_PASSWORD = user.password;
}
