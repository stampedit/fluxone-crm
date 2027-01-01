-- FluxOne customer acquisition pipeline completion.
-- Additive/backward compatible: existing lead rows and legacy statuses remain readable.

alter table public.leads
  add column if not exists industry text,
  add column if not exists lead_score integer not null default 0,
  add column if not exists monthly_recurring_revenue numeric not null default 0,
  add column if not exists proposal_value numeric not null default 0,
  add column if not exists qualified_at timestamptz,
  add column if not exists contacted_at timestamptz,
  add column if not exists responded_at timestamptz,
  add column if not exists interested_confirmed_at timestamptz,
  add column if not exists walkthrough_at timestamptz,
  add column if not exists proposal_sent_at timestamptz,
  add column if not exists negotiation_started_at timestamptz,
  add column if not exists won_at timestamptz,
  add column if not exists lost_at timestamptz,
  add column if not exists won_reason text,
  add column if not exists lost_reason text,
  add column if not exists next_action text;

alter table public.leads drop constraint if exists leads_monthly_recurring_revenue_check;
alter table public.leads add constraint leads_monthly_recurring_revenue_check
  check (monthly_recurring_revenue >= 0) not valid;
alter table public.leads drop constraint if exists leads_proposal_value_check;
alter table public.leads add constraint leads_proposal_value_check
  check (proposal_value >= 0) not valid;
alter table public.leads drop constraint if exists leads_lead_score_check;
alter table public.leads add constraint leads_lead_score_check
  check (lead_score between 0 and 100) not valid;

-- Current ten-stage sales pipeline, while preserving legacy values already used by
-- historical rows. NOT VALID means the migration cannot fail because old data exists.
alter table public.leads drop constraint if exists leads_status_check;
alter table public.leads add constraint leads_status_check
  check (status in (
    'new', 'qualified', 'contacted', 'responded', 'interested',
    'walkthrough_scheduled', 'proposal_sent', 'negotiation', 'won', 'lost',
    'meeting_booked', 'walkthrough', 'client',
    'Lead', 'Contacted', 'Prospect', 'Client', 'Lost', 'Scheduled', 'No email found'
  )) not valid;

create index if not exists leads_account_status_idx on public.leads(account_id, status);
create index if not exists leads_account_follow_up_idx on public.leads(account_id, follow_up_date)
  where follow_up_date is not null and follow_up_date <> '';
create index if not exists leads_account_industry_idx on public.leads(account_id, industry);
create index if not exists leads_account_email_idx on public.leads(account_id, lower(email))
  where email is not null and email <> '';

-- Keep milestone timestamps truthful and automatic when the pipeline stage changes.
-- Owners can still correct walkthrough/proposal/revenue details manually.
create or replace function public.leads_pipeline_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    if new.status = 'qualified' and new.qualified_at is null then new.qualified_at := now(); end if;
    if new.status = 'contacted' and new.contacted_at is null then new.contacted_at := now(); end if;
    if new.status = 'responded' and new.responded_at is null then new.responded_at := now(); end if;
    if new.status = 'interested' and new.interested_confirmed_at is null then new.interested_confirmed_at := now(); end if;
    if new.status = 'proposal_sent' and new.proposal_sent_at is null then new.proposal_sent_at := now(); end if;
    if new.status = 'negotiation' and new.negotiation_started_at is null then new.negotiation_started_at := now(); end if;
    if new.status = 'won' then
      if new.won_at is null then new.won_at := now(); end if;
      new.lost_at := null;
    end if;
    if new.status = 'lost' then
      if new.lost_at is null then new.lost_at := now(); end if;
      new.won_at := null;
    end if;
  end if;

  if new.lead_score < 0 then new.lead_score := 0; end if;
  if new.lead_score > 100 then new.lead_score := 100; end if;
  if new.monthly_recurring_revenue < 0 then new.monthly_recurring_revenue := 0; end if;
  if new.proposal_value < 0 then new.proposal_value := 0; end if;
  if new.estimated_value < 0 then new.estimated_value := 0; end if;
  if new.email is not null then new.email := lower(trim(new.email)); end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists leads_pipeline_integrity on public.leads;
create trigger leads_pipeline_integrity
  before insert or update on public.leads
  for each row execute function public.leads_pipeline_integrity();

-- Database-level duplicate prevention. Email duplicates are blocked regardless of
-- capitalization. Business duplicates are judged by normalized business name plus
-- normalized location fields so separate franchise locations can coexist.
create or replace function public.leads_duplicate_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is not null and btrim(new.email) <> '' and exists (
    select 1 from public.leads existing
    where existing.account_id = new.account_id
      and existing.id is distinct from new.id
      and lower(btrim(coalesce(existing.email, ''))) = lower(btrim(new.email))
  ) then
    raise exception 'A lead with this email address already exists in this workspace' using errcode = '23505';
  end if;

  if exists (
    select 1 from public.leads existing
    where existing.account_id = new.account_id
      and existing.id is distinct from new.id
      and lower(btrim(coalesce(existing.business_name, ''))) = lower(btrim(coalesce(new.business_name, '')))
      and lower(btrim(coalesce(existing.address, ''))) = lower(btrim(coalesce(new.address, '')))
      and lower(btrim(coalesce(existing.city, ''))) = lower(btrim(coalesce(new.city, '')))
      and lower(btrim(coalesce(existing.state, ''))) = lower(btrim(coalesce(new.state, '')))
  ) then
    raise exception 'A lead for this business and location already exists in this workspace' using errcode = '23505';
  end if;

  return new;
end;
$$;

drop trigger if exists leads_duplicate_guard on public.leads;
create trigger leads_duplicate_guard
  before insert or update of business_name,email,address,city,state,account_id on public.leads
  for each row execute function public.leads_duplicate_guard();
