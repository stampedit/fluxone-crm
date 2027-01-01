-- Workspace-specific sender identity and outreach compliance settings.
-- Additive only; no mailbox authorization or provider behavior changes.

create table if not exists public.workspace_settings (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  display_name text not null default 'James Minor',
  job_title text not null default 'Owner',
  company_name text not null default 'Minor Cleaning Service LLC',
  business_email text not null default 'contact@minorcleaningservices.com',
  reply_to_email text,
  business_phone text not null default '(605) 940-8363',
  website text not null default 'minorcleaningservices.com',
  mailing_address text not null default '',
  email_signature text not null default '',
  opt_out_text text not null default 'If you would rather not receive occasional cleaning service emails, reply "no thanks" and I will remove you.',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (length(display_name) <= 120),
  check (length(company_name) <= 160),
  check (length(email_signature) <= 2000),
  check (length(opt_out_text) <= 1000)
);

alter table public.workspace_settings enable row level security;
revoke all on public.workspace_settings from anon;

create policy workspace_settings_select on public.workspace_settings for select to authenticated
  using (public.is_account_member(account_id, array['admin','operator']));
create policy workspace_settings_insert on public.workspace_settings for insert to authenticated
  with check (public.is_account_member(account_id, array['admin']));
create policy workspace_settings_update on public.workspace_settings for update to authenticated
  using (public.is_account_member(account_id, array['admin']))
  with check (public.is_account_member(account_id, array['admin']));
create policy workspace_settings_delete on public.workspace_settings for delete to authenticated
  using (public.is_account_member(account_id, array['admin']));

create or replace function public.workspace_settings_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.display_name := trim(new.display_name);
  new.company_name := trim(new.company_name);
  new.business_email := lower(trim(new.business_email));
  if new.reply_to_email is not null then
    new.reply_to_email := nullif(lower(trim(new.reply_to_email)), '');
  end if;
  new.website := trim(new.website);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists workspace_settings_integrity on public.workspace_settings;
create trigger workspace_settings_integrity
  before insert or update on public.workspace_settings
  for each row execute function public.workspace_settings_integrity();
