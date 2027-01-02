import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';

const isSet = (name, placeholder) => Boolean(process.env[name] && process.env[name] !== placeholder);

// Reports which server-side integrations are configured. Never returns key values.
export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin'] });
  if (auth.response) return auth.response;

  return NextResponse.json({
    googlePlaces: isSet('GOOGLE_PLACES_API_KEY', 'your_google_places_api_key'),
    hunter: isSet('HUNTER_API_KEY', 'your_hunter_api_key'),
    legacySmtp: process.env.LEGACY_SMTP_ENABLED === 'true' && isSet('SMTP_USER') && isSet('SMTP_PASS'),
  });
}
