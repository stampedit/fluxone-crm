-- FluxOne 2.0 Phase A: trusted account membership, role-based RLS, and
-- database columns for pipeline data that previously lived only in localStorage.
-- Additive: no tables or business rows are dropped.

-- 1. Account membership (source of truth for account + role) ---------------
create table if not exists public.account_members (
  account_id uuid not null references public.accounts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'employee' check (role in ('admin', 'operator', 'employee')),
  created_at timestamptz not null default now(),
  primary key (account_id, user_id)
);
create index if not exists account_members_user_id_idx on public.account_members(user_id);

-- Backfill from the legacy users table. Match on id first (FIX_USER_ID.sql aligned
-- users.id with auth.users.id), then on a confirmed auth email.
insert into public.account_members (account_id, user_id, role)
select u.account_id, a.id,
       case when u.role in ('admin', 'operator', 'employee') then u.role else 'employee' end
from public.users u
join auth.users a on a.id = u.id
where u.account_id is not null
on conflict do nothing;

insert into public.account_members (account_id, user_id, role)
select u.account_id, a.id,
       case when u.role in ('admin', 'operator', 'employee') then u.role else 'employee' end
from public.users u
join auth.users a on lower(a.email) = lower(u.email) and a.email_confirmed_at is not null
where u.account_id is not null
on conflict do nothing;

-- 2. Membership helpers ------------------------------------------------------
create or replace function public.is_account_member(p_account_id uuid, p_roles text[] default null)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.account_members m
    where m.account_id = p_account_id
      and m.user_id = auth.uid()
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
  where m.user_id = auth.uid()
  order by m.created_at, m.account_id;
$$;

revoke all on function public.is_account_member(uuid, text[]) from public, anon;
revoke all on function public.current_memberships() from public, anon;
grant execute on function public.is_account_member(uuid, text[]) to authenticated;
grant execute on function public.current_memberships() to authenticated;

-- 3. Pipeline data previously kept only in the browser ------------------------
create table if not exists public.lead_groups (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  name text not null,
  color text,
  created_at timestamptz not null default now()
);
create index if not exists lead_groups_account_id_idx on public.lead_groups(account_id);

alter table public.leads add column if not exists group_id uuid references public.lead_groups(id) on delete set null;
-- Local wall-clock "YYYY-MM-DD" or "YYYY-MM-DDTHH:MM", exactly as the UI already uses it.
alter table public.leads add column if not exists follow_up_date text;
alter table public.leads add column if not exists schedule_notes text;
alter table public.leads add column if not exists note_entries jsonb not null default '[]'::jsonb;

create index if not exists leads_account_id_idx on public.leads(account_id);
create index if not exists clients_account_id_idx on public.clients(account_id);

-- 4. Row Level Security -------------------------------------------------------
-- Replace every existing policy (the legacy scripts left either recursive or
-- permissive policies, or RLS disabled entirely).
do $$
declare r record;
begin
  for r in
    select policyname, tablename from pg_policies
    where schemaname = 'public'
      and tablename in ('accounts', 'users', 'account_members', 'leads', 'clients', 'jobs',
                        'employees', 'invoices', 'lead_messages', 'email_templates',
                        'lead_campaigns', 'lead_activities', 'lead_groups')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

alter table public.accounts enable row level security;
alter table public.users enable row level security;
alter table public.account_members enable row level security;
alter table public.leads enable row level security;
alter table public.clients enable row level security;
alter table public.jobs enable row level security;
alter table public.employees enable row level security;
alter table public.invoices enable row level security;
alter table public.lead_messages enable row level security;
alter table public.email_templates enable row level security;
alter table public.lead_campaigns enable row level security;
alter table public.lead_activities enable row level security;
alter table public.lead_groups enable row level security;

-- Nothing is reachable without signing in.
revoke all on public.accounts, public.users, public.account_members, public.leads, public.clients,
  public.jobs, public.employees, public.invoices, public.lead_messages, public.email_templates,
  public.lead_campaigns, public.lead_activities, public.lead_groups from anon;

-- accounts: members read, admins rename. Creation happens server-side only.
create policy accounts_select on public.accounts for select to authenticated
  using (public.is_account_member(id));
create policy accounts_update on public.accounts for update to authenticated
  using (public.is_account_member(id, array['admin']))
  with check (public.is_account_member(id, array['admin']));

-- account_members: read own memberships; admins see their team. No client writes.
create policy account_members_select on public.account_members for select to authenticated
  using (user_id = auth.uid() or public.is_account_member(account_id, array['admin']));

-- users (legacy profile table): own row only, read-only, and never the password column.
revoke all on public.users from authenticated;
grant select (id, name, email, account_id, role, status, last_login, created_at) on public.users to authenticated;
create policy users_select_self on public.users for select to authenticated
  using (id = auth.uid());

-- Sales data: admins and operators read/write; only admins delete.
do $$
declare t text;
begin
  foreach t in array array['leads', 'clients', 'lead_messages', 'email_templates',
                           'lead_campaigns', 'lead_activities', 'lead_groups']
  loop
    execute format($f$
      create policy %1$s_select on public.%1$I for select to authenticated
        using (public.is_account_member(account_id, array['admin','operator']));
      create policy %1$s_insert on public.%1$I for insert to authenticated
        with check (public.is_account_member(account_id, array['admin','operator']));
      create policy %1$s_update on public.%1$I for update to authenticated
        using (public.is_account_member(account_id, array['admin','operator']))
        with check (public.is_account_member(account_id, array['admin','operator']));
      create policy %1$s_delete on public.%1$I for delete to authenticated
        using (public.is_account_member(account_id, array['admin']));
    $f$, t);
  end loop;
end $$;

-- jobs: every member sees and updates the schedule; admins/operators create; admins delete.
create policy jobs_select on public.jobs for select to authenticated
  using (public.is_account_member(account_id));
create policy jobs_insert on public.jobs for insert to authenticated
  with check (public.is_account_member(account_id, array['admin','operator']));
create policy jobs_update on public.jobs for update to authenticated
  using (public.is_account_member(account_id))
  with check (public.is_account_member(account_id));
create policy jobs_delete on public.jobs for delete to authenticated
  using (public.is_account_member(account_id, array['admin']));

-- employees / invoices: admins and operators; only admins delete.
do $$
declare t text;
begin
  foreach t in array array['employees', 'invoices']
  loop
    execute format($f$
      create policy %1$s_select on public.%1$I for select to authenticated
        using (public.is_account_member(account_id, array['admin','operator']));
      create policy %1$s_insert on public.%1$I for insert to authenticated
        with check (public.is_account_member(account_id, array['admin','operator']));
      create policy %1$s_update on public.%1$I for update to authenticated
        using (public.is_account_member(account_id, array['admin','operator']))
        with check (public.is_account_member(account_id, array['admin','operator']));
      create policy %1$s_delete on public.%1$I for delete to authenticated
        using (public.is_account_member(account_id, array['admin']));
    $f$, t);
  end loop;
end $$;

-- 5. Allow every pipeline stage the UI uses, plus the labels the legacy Leads page writes.
--    NOT VALID so legacy rows never block the migration.
alter table public.leads drop constraint if exists leads_status_check;
alter table public.leads add constraint leads_status_check
  check (status in (
    'new', 'contacted', 'meeting_booked', 'walkthrough', 'interested', 'won', 'lost', 'client',
    'Lead', 'Contacted', 'Prospect', 'Client', 'Lost', 'Scheduled', 'No email found'
  ))
  not valid;
