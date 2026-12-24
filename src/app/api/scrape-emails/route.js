import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { safeFetch, UnsafeUrlError } from '@/lib/server/safeFetch';

const FETCH_OPTIONS = {
  headers: {
    'User-Agent': 'FluxOneBot/1.0 (+business contact lookup)',
    Accept: 'text/html,application/xhtml+xml',
    'Accept-Language': 'en-US,en;q=0.9',
  },
  timeoutMs: 8000,
  maxBytes: 1024 * 1024,
  maxRedirects: 3,
};

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const STRICT_EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const EXCLUDE_PATTERNS = [
  'sentry', 'wixpress', 'example.com', 'domain.com', 'yourdomain',
  'email.com', 'test.com', 'sample.org', 'noreply', 'no-reply',
  '.png', '.jpg', '.gif', '.webp', '.svg', '.css', '.js',
  'sentry.io', 'googletagmanager', 'google-analytics', 'facebook.com',
  'schema.org', 'w3.org', 'data:', 'blob:',
];

const cleanEmails = (emails) =>
  [...new Set(emails.map((e) => e.toLowerCase().trim()))].filter(
    (e) => STRICT_EMAIL_RE.test(e) && e.length <= 80 && !EXCLUDE_PATTERNS.some((p) => e.includes(p))
  );

const extractEmails = (html) => {
  const mailto = [];
  const mailtoRe = /mailto:([^"'?\s>]+)/gi;
  let m;
  while ((m = mailtoRe.exec(html)) !== null) mailto.push(m[1]);
  // mailto: links first — they are the most reliable.
  return cleanEmails([...mailto, ...(html.match(EMAIL_RE) || [])]);
};

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;

  const { searchParams } = new URL(request.url);
  const website = (searchParams.get('website') || '').trim();
  if (!website || website.length > 2048) {
    return NextResponse.json({ error: 'Website parameter is required' }, { status: 400 });
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(website) && !/^https?:\/\//i.test(website)) {
    return NextResponse.json({ emails: [], error: 'That website address is not allowed.' }, { status: 400 });
  }
  const url = /^https?:\/\//i.test(website) ? website : `https://${website}`;

  let page;
  try {
    page = await safeFetch(url, FETCH_OPTIONS);
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      return NextResponse.json({ emails: [], error: 'That website address is not allowed.' }, { status: 400 });
    }
    return NextResponse.json({ emails: [], error: 'Could not fetch website' });
  }

  if (!page.ok) {
    return NextResponse.json({ emails: [], error: `HTTP ${page.status || 'unknown'}` });
  }

  let emails = extractEmails(page.text);

  if (emails.length === 0) {
    const contactHref = page.text.match(/href=["']([^"']*contact[^"']*)["']/i)?.[1];
    if (contactHref) {
      try {
        const contactUrl = new URL(contactHref, page.url);
        // Only follow the contact link on the same site.
        if (contactUrl.hostname === new URL(page.url).hostname) {
          const contact = await safeFetch(contactUrl.toString(), FETCH_OPTIONS);
          if (contact.ok) emails = extractEmails(contact.text);
        }
      } catch {
        // Contact page is optional.
      }
    }
  }

  return NextResponse.json({ emails, source: 'website_scrape' });
}
