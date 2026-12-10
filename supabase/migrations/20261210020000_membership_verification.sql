-- FluxOne 2.0 Phase A: membership verification.
-- Legacy `users` rows may have been written by anyone while RLS was disabled, so
-- memberships derived from them start as `pending` and grant nothing until the
-- account owner confirms them. Only `active` memberships count anywhere.

alter table public.account_members
  add column if not exists status text not null default 'active',
  add column if not exists source text not null default 'invite',
  add column if not exists review_flags text[] not null default '{}',
  add column if not exists reviewed_by uuid references auth.users(id) on delete set null,
  add column if not exists reviewed_at timestamptz;

alter table public.account_members drop constraint if exists account_members_status_check;
alter table public.account_members add constraint account_members_status_check
  check (status in ('active', 'pending', 'rejected'));
alter table public.account_members drop constraint if exists account_members_source_check;
alter table public.account_members add constraint account_members_source_check
  check (source in ('invite', 'legacy_users', 'owner_confirmed'));

-- 1. Only active memberships grant access ------------------------------------
create or replace function public.is_account_member(p_account_id uuid, p_roles text[] default null)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.account_members m
    where m.account_id = p_account_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and (p_roles is null or m.role = any (p_roles))
  );
$$;

create or replace function public.current_memberships()
returns table (account_id uuid, account_name text, role text)
language sql stable security definer
set search_path = ''
as $$
  select m.account_id, a.name, m.role
  from public.account_members m
  join public.accounts a on a.id = m.account_id
  where m.user_id = auth.uid() and m.status = 'active'
  order by m.created_at, m.account_id;
$$;

-- Lets the login screen say "waiting for approval" instead of "no workspace".
create or replace function public.pending_memberships()
returns table (account_id uuid, account_name text)
language sql stable security definer
set search_path = ''
as $$
  select m.account_id, a.name
  from public.account_members m
  join public.accounts a on a.id = m.account_id
  where m.user_id = auth.uid() and m.status = 'pending';
$$;
revoke all on function public.pending_memberships() from public, anon;
grant execute on function public.pending_memberships() to authenticated;

-- 2. Import legacy profiles as pending, with review flags ---------------------
create or replace function public.backfill_legacy_memberships()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare inserted integer;
begin
  with candidates as (
    select distinct on (u.account_id, a.id)
      u.account_id, a.id as user_id, u.role as legacy_role,
      (a.id = u.id) as id_match, a.email_confirmed_at is not null as confirmed
    from public.users u
    join auth.users a
      on a.id = u.id or (lower(a.email) = lower(u.email) and a.email_confirmed_at is not null)
    join public.accounts acc on acc.id = u.account_id
    order by u.account_id, a.id, (a.id = u.id) desc
  ), flagged as (
    select c.*,
      array_remove(array[
        case when c.legacy_role = 'admin' then 'admin_role_claimed' end,
        case when c.legacy_role is null or c.legacy_role not in ('admin', 'operator', 'employee') then 'unknown_role' end,
        case when not c.id_match then 'matched_by_email_only' end,
        case when not c.confirmed then 'email_unconfirmed' end,
        case when (select count(distinct u2.account_id) from public.users u2
                   where lower(u2.email) = (select lower(email) from auth.users where id = c.user_id)) > 1
             then 'multiple_accounts' end
      ], null) as flags
    from candidates c
  )
  insert into public.account_members (account_id, user_id, role, status, source, review_flags)
  select f.account_id, f.user_id,
         case when f.legacy_role in ('admin', 'operator', 'employee') then f.legacy_role else 'employee' end,
         'pending', 'legacy_users', f.flags
  from flagged f
  on conflict (account_id, user_id) do nothing;
  get diagnostics inserted = row_count;
  return inserted;
end;
$$;
revoke all on function public.backfill_legacy_memberships() from public, anon, authenticated;
grant execute on function public.backfill_legacy_memberships() to service_role;

select public.backfill_legacy_memberships();

-- 3. Owner confirmation (run as the database owner in the Supabase SQL editor) --
-- Activates the named login as admin of the account. This is the lockout-proof
-- path: it needs database access, not an app session.
create or replace function public.confirm_account_owner(p_account_id uuid, p_email text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare v_user uuid;
begin
  select id into v_user from auth.users
  where lower(email) = lower(p_email) and email_confirmed_at is not null;
  if v_user is null then
    raise exception 'No confirmed Supabase Auth user with email %', p_email;
  end if;
  if not exists (select 1 from public.accounts where id = p_account_id) then
    raise exception 'Account % does not exist', p_account_id;
  end if;
  insert into public.account_members (account_id, user_id, role, status, source, reviewed_by, reviewed_at)
  values (p_account_id, v_user, 'admin', 'active', 'owner_confirmed', v_user, now())
  on conflict (account_id, user_id) do update
    set role = 'admin', status = 'active', source = 'owner_confirmed', reviewed_by = v_user, reviewed_at = now();
end;
$$;
revoke all on function public.confirm_account_owner(uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_account_owner(uuid, text) to service_role;

-- 4. Review report (database owner / service role only) -----------------------
create or replace function public.membership_review_report()
returns table (
  account_id uuid, account_name text, email text, role text, status text, source text,
  review_flags text[], auth_created_at timestamptz, last_sign_in_at timestamptz, email_confirmed boolean
)
language sql stable security definer
set search_path = ''
as $$
  select m.account_id, acc.name, a.email::text, m.role, m.status, m.source, m.review_flags,
         a.created_at, a.last_sign_in_at, a.email_confirmed_at is not null
  from public.account_members m
  join public.accounts acc on acc.id = m.account_id
  join auth.users a on a.id = m.user_id
  order by acc.name, (m.status = 'active') desc, m.role, a.email;
$$;
revoke all on function public.membership_review_report() from public, anon, authenticated;
grant execute on function public.membership_review_report() to service_role;

-- 5. In-app review by an active admin of the same account ---------------------
create or replace function public.account_team(p_account_id uuid)
returns table (
  user_id uuid, email text, role text, status text, source text, review_flags text[],
  created_at timestamptz, last_sign_in_at timestamptz
)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.is_account_member(p_account_id, array['admin']) then
    raise exception 'Only workspace admins can view the team' using errcode = '42501';
  end if;
  return query
    select m.user_id, a.email::text, m.role, m.status, m.source, m.review_flags, m.created_at, a.last_sign_in_at
    from public.account_members m
    join auth.users a on a.id = m.user_id
    where m.account_id = p_account_id
    order by (m.status = 'pending') desc, a.email;
end;
$$;
revoke all on function public.account_team(uuid) from public, anon;
grant execute on function public.account_team(uuid) to authenticated;

create or replace function public.review_membership(
  p_account_id uuid, p_user_id uuid, p_decision text, p_role text default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_account_member(p_account_id, array['admin']) then
    raise exception 'Only workspace admins can review memberships' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'reject') then
    raise exception 'Decision must be approve or reject';
  end if;
  if p_role is not null and p_role not in ('admin', 'operator', 'employee') then
    raise exception 'Unknown role %', p_role;
  end if;
  update public.account_members
     set status = case when p_decision = 'approve' then 'active' else 'rejected' end,
         role = coalesce(p_role, role),
         reviewed_by = auth.uid(),
         reviewed_at = now()
   where account_id = p_account_id and user_id = p_user_id;
  if not found then
    raise exception 'Membership not found';
  end if;
end;
$$;
revoke all on function public.review_membership(uuid, uuid, text, text) from public, anon;
grant execute on function public.review_membership(uuid, uuid, text, text) to authenticated;

-- 6. Never leave an account with no active admin -----------------------------
create or replace function public.prevent_admin_lockout()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if old.status = 'active' and old.role = 'admin'
     and exists (select 1 from public.accounts where id = old.account_id) -- not an account deletion
     and (tg_op = 'DELETE' or new.status <> 'active' or new.role <> 'admin')
     and not exists (
       select 1 from public.account_members m
       where m.account_id = old.account_id and m.user_id <> old.user_id
         and m.status = 'active' and m.role = 'admin')
  then
    raise exception 'An account must keep at least one active admin';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists account_members_prevent_admin_lockout on public.account_members;
create trigger account_members_prevent_admin_lockout
  before update or delete on public.account_members
  for each row execute function public.prevent_admin_lockout();
