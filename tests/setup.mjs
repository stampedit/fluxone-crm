import { localSupabaseEnv } from './helpers/localEnv.mjs';

// Override anything inherited from the shell or .env files so a hosted project can never be used.
Object.assign(process.env, localSupabaseEnv());
delete process.env.GOOGLE_PLACES_API_KEY;
delete process.env.HUNTER_API_KEY;
delete process.env.LEGACY_SMTP_ENABLED;
