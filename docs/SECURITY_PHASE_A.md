# FluxOne 2.0 — Phase A: audit and security foundation

## Audit findings (before this change)

| Area | Finding | Severity |
|---|---|---|
| Login | Any email/password signed in "offline" as **admin** when Supabase failed or the email was unknown; a hard-coded owner login and account ID were built in. | Critical |
| Identity | Role, permissions and `account_id` came from `localStorage` and were trusted by the UI and queries. | Critical |
| Database | `SETUP_ALL_TABLES.sql` / `RLS_POLICIES.sql` dropped policies and **disabled RLS**; the anon key (public) could read/write every table, including `users.password` (plaintext). | Critical |
| API routes | `/api/google-places*`, `/api/hunter-email`, `/api/scrape-emails`, `/api/send-email`, `/api/spell-check` had no authentication. | High |
| Keys | Google Places and Hunter keys were `NEXT_PUBLIC_*` (shipped to every browser) and also editable in Settings → Integrations (stored in `localStorage`). | High |
| SSRF | `/api/scrape-emails` fetched any URL (internal IPs, cloud metadata, any port, unbounded size, no timeout). | High |
| SMTP | `/api/send-email` was an open relay with `rejectUnauthorized: false`. | High |
| Data | Supabase failures silently fell back to `localStorage`, so records could exist only in one browser; pipeline groups, notes, tags, status, follow-ups and meeting notes were *always* browser-only. | High |
| Secrets in repo | `password123` demo login was printed on the login page and in README/guides; production project ref in setup scripts. | Medium |
| Build | `next build` crashed when Supabase env vars were missing. | Medium |
| Tests | None. | Medium |

## What changed

- **Auth**: Supabase Auth only. No offline mode, no built-in users. Role and account come from `account_members` via the `current_memberships()` RPC. Logins without a workspace are signed out. Unknown roles get no permissions. `AuthGuard` re-verifies the session with Supabase on every protected page.
- **Database** (`supabase/migrations/`):
  - `20261210000000_baseline_legacy_schema.sql` — the existing tables, idempotent (`create table if not exists`), no RLS disabling, no demo rows.
  - `20261210010000_v2_security_foundation.sql` — additive only: `account_members` (backfilled from `users`), `lead_groups`, new lead columns (`group_id`, `follow_up_date`, `schedule_notes`, `note_entries`), RLS on every business table with account- and role-scoped policies, anon access revoked, `users.password` no longer readable by clients.
- **APIs**: every route requires a Supabase bearer token and an account membership (`src/lib/server/auth.js`); paid lead-search routes are admin/operator only. Browser calls go through `authFetch`.
- **Keys**: server-only `GOOGLE_PLACES_API_KEY` / `HUNTER_API_KEY`. Settings → Integrations now only shows "Configured / Not configured" (admin-only `/api/integrations/status`).
- **SSRF**: `src/lib/server/safeFetch.js` — http(s) only, ports 80/443, DNS resolved and every address checked against private/loopback/link-local/metadata/special ranges, redirects re-validated, 8 s timeout, 1 MB cap.
- **SMTP**: `/api/send-email` is admin-only and disabled unless `LEGACY_SMTP_ENABLED=true`; TLS verification restored. Real outreach will use Microsoft Graph with approvals in a later phase.
- **Data**: `supabaseService.js` writes only to Supabase and throws on failure; a global banner shows "Couldn't save … Nothing was saved in its place". Pipeline, Schedule and Dashboard read/write the new columns instead of `localStorage`.
- **Browser data recovery**: Settings → Data lists records an older version left in this browser and imports them into Supabase (duplicates skipped). The browser copy is archived under `fluxone_imported_*`, never deleted.
- **Removed**: legacy setup/fix SQL scripts, diagnostic scripts with production details, old auth backups, `/dev-test` page, demo credentials in docs.

## Owner actions before deploying (not done by Devin)

1. **Change the FluxOne password** if it was ever `password123`, and drop the plaintext column once confirmed unused: `update public.users set password = null;`.
2. **Check production RLS**: Supabase → Table Editor. If tables say "RLS disabled", the data has been publicly readable with the anon key.
3. **Rotate the Google Places and Hunter keys** (they were public) and set them in Vercel as `GOOGLE_PLACES_API_KEY` and `HUNTER_API_KEY` (no `NEXT_PUBLIC_`). Remove `NEXT_PUBLIC_GOOGLE_PLACES_API_KEY` / `NEXT_PUBLIC_HUNTER_API_KEY`.
4. **Back up production**, then apply the two migrations (`supabase db push` or SQL editor, in order). Both are additive and idempotent.
5. **Verify memberships**: `select * from public.account_members;` — every person who should sign in needs a row with role `admin`, `operator` or `employee`. Add missing ones:
   `insert into public.account_members (account_id, user_id, role) values ('<account uuid>', '<auth user uuid>', 'admin');`
6. Deploy, sign in, and use **Settings → Data** on each browser that was used before to import browser-only records.

## Local development and tests

```bash
npx supabase start      # local stack in Docker, applies supabase/migrations
npx supabase status -o env   # copy API_URL / ANON_KEY into .env.local
npm run dev
npm test                # unit + integration (RLS, API auth, SSRF, login)
```

`tests/setup.mjs` forces the local Supabase URL and refuses any non-local host, so tests can never touch production.

## Known gaps (next phases)

- Messages page still stores sent/scheduled messages in `localStorage` and uses `mailto:`; it will be replaced by the approval-based outreach pipeline + Microsoft Graph.
- Registration still checks the invite code in the browser and new sign-ups need a membership row added by an admin; replace with server-side invites.
- Lead Finder/Leads/Clients pages still read the cached user for display only (RLS enforces access).
