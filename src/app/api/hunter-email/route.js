import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';

const DOMAIN_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/i;

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);
  const domain = (searchParams.get('domain') || '').trim().toLowerCase();

  if (!DOMAIN_RE.test(domain)) {
    return NextResponse.json({ error: 'A valid domain is required' }, { status: 400 });
  }

  const apiKey = process.env.HUNTER_API_KEY;

  if (!apiKey || apiKey === 'your_hunter_api_key') {
    return NextResponse.json({ error: 'Hunter API key not configured', code: 'not_configured' }, { status: 503 });
  }

  try {
    const params = new URLSearchParams({ domain, api_key: apiKey, limit: '10' });
    const response = await fetch(`https://api.hunter.io/v2/domain-search?${params}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      return NextResponse.json(
        { error: errorData?.errors?.[0]?.details || `Hunter.io API returned ${response.status}` },
        { status: response.status === 429 ? 429 : 502 }
      );
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('Hunter.io API error:', error.message);
    return NextResponse.json({ error: 'Failed to fetch from Hunter.io' }, { status: 502 });
  }
}
