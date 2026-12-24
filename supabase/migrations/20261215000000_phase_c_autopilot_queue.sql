-- FluxOne 2.0 Phase C: controlled Autopilot queue, campaign configuration,
-- research/qualification artifacts, human approval state, and activity history.
-- Additive: no autonomous sending or external workflow activation is enabled.

alter table public.lead_campaigns
  add column if not exists service_area text not null default 'Sioux Falls, SD',
  add column if not exists target_industries jsonb not null default '["property_management","apartment_complexes","commercial_offices","car_dealerships","contractors","industrial_facilities"]'::jsonb,
  add column if not exists discovery_mode text not null default 'manual',
  add column if not exists outreach_mode text not null default 'human_approval',
  add column if not exists daily_send_limit integer not null default 10,
  add column if not exists autopilot_enabled boolean not null default false;

alter table public.lead_campaigns drop constraint if exists lead_campaigns_status_check;
alter table public.lead_campaigns add constraint lead_campaigns_status_check
  check (status in ('draft', 'active', 'paused', 'completed')) not valid;
alter table public.lead_campaigns drop constraint if exists lead_campaigns_daily_send_limit_check;
alter table public.lead_campaigns add constraint lead_campaigns_daily_send_limit_check
  check (daily_send_limit between 1 and 100) not valid;
alter table public.lead_campaigns drop constraint if exists lead_campaigns_discovery_mode_check;
alter table public.lead_campaigns add constraint lead_campaigns_discovery_mode_check
  check (discovery_mode in ('manual')) not valid;
alter table public.lead_campaigns drop constraint if exists lead_campaigns_outreach_mode_check;
alter table public.lead_campaigns add constraint lead_campaigns_outreach_mode_check
  check (outreach_mode in ('human_approval')) not valid;

create table if not exists public.autopilot_queue_items (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  campaign_id uuid references public.lead_campaigns(id) on delete set null,
  lead_id uuid not null references public.leads(id) on delete cascade,
  status text not null default 'queued',
  stage text not null default 'queued',
  priority integer not null default 100,
  attempts integer not null default 0,
  max_attempts integer not null default 2,
  claimed_at timestamptz,
  claimed_by uuid references auth.users(id) on delete set null,
  research jsonb not null default '{}'::jsonb,
  qualification jsonb not null default '{}'::jsonb,
  contacts jsonb not null default '[]'::jsonb,
  draft_message_id uuid references public.lead_messages(id) on delete set null,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, lead_id),
  check (status in (
    'queued', 'researching', 'researched', 'qualified', 'drafting', 'draft_ready',
    'approved', 'needs_revision', 'paused', 'skipped', 'failed'
  )),
  check (attempts >= 0),
  check (max_attempts > 0)
);

create index if not exists autopilot_queue_account_status_idx
  on public.autopilot_queue_items(account_id, status, priority, created_at);
create index if not exists autopilot_queue_campaign_idx
  on public.autopilot_queue_items(campaign_id, status);
create index if not exists autopilot_queue_lead_idx
  on public.autopilot_queue_items(lead_id);
create index if not exists autopilot_queue_draft_idx
  on public.autopilot_queue_items(draft_message_id);

alter table public.autopilot_queue_items enable row level security;
revoke all on public.autopilot_queue_items from anon;

create policy autopilot_queue_select on public.autopilot_queue_items for select to authenticated
  using (public.is_account_member(account_id, array['admin','operator']));
create policy autopilot_queue_insert on public.autopilot_queue_items for insert to authenticated
  with check (public.is_account_member(account_id, array['admin','operator']));
create policy autopilot_queue_update on public.autopilot_queue_items for update to authenticated
  using (public.is_account_member(account_id, array['admin','operator']))
  with check (public.is_account_member(account_id, array['admin','operator']));
create policy autopilot_queue_delete on public.autopilot_queue_items for delete to authenticated
  using (public.is_account_member(account_id, array['admin']));

drop trigger if exists autopilot_queue_items_prevent_account_move on public.autopilot_queue_items;
create trigger autopilot_queue_items_prevent_account_move
  before update on public.autopilot_queue_items
  for each row execute function public.prevent_account_reassignment();

create or replace function public.autopilot_queue_items_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.leads l
    where l.id = new.lead_id and l.account_id = new.account_id
  ) then
    raise exception 'Queued lead must belong to the same account' using errcode = '23503';
  end if;

  if new.campaign_id is not null and not exists (
    select 1 from public.lead_campaigns c
    where c.id = new.campaign_id and c.account_id = new.account_id
  ) then
    raise exception 'Queue campaign must belong to the same account' using errcode = '23503';
  end if;

  if new.draft_message_id is not null and not exists (
    select 1 from public.lead_messages m
    where m.id = new.draft_message_id and m.account_id = new.account_id
  ) then
    raise exception 'Draft message must belong to the same account' using errcode = '23503';
  end if;

  return new;
end;
$$;

drop trigger if exists autopilot_queue_items_integrity on public.autopilot_queue_items;
create trigger autopilot_queue_items_integrity
  before insert or update on public.autopilot_queue_items
  for each row execute function public.autopilot_queue_items_integrity();

create or replace function public.touch_autopilot_queue_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists autopilot_queue_items_touch on public.autopilot_queue_items;
create trigger autopilot_queue_items_touch
  before update on public.autopilot_queue_items
  for each row execute function public.touch_autopilot_queue_item();

create or replace function public.enqueue_autopilot_leads(
  p_account_id uuid,
  p_campaign_id uuid,
  p_lead_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted integer := 0;
begin
  if not public.is_account_member(p_account_id, array['admin','operator']) then
    raise exception 'You do not have access to that workspace' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.lead_campaigns c
    where c.id = p_campaign_id and c.account_id = p_account_id
  ) then
    raise exception 'Campaign must belong to the same account' using errcode = '23503';
  end if;
  if exists (
    select 1 from public.leads l
    where l.id = any (p_lead_ids) and l.account_id is distinct from p_account_id
  ) then
    raise exception 'Queued leads must belong to the same account' using errcode = '23503';
  end if;

  insert into public.autopilot_queue_items (account_id, campaign_id, lead_id)
  select p_account_id, p_campaign_id, lead_id
  from unnest(p_lead_ids) lead_id
  on conflict (account_id, lead_id) do nothing;
  get diagnostics v_inserted = row_count;

  update public.lead_campaigns c
  set total_leads = (
      select count(*) from public.autopilot_queue_items q where q.campaign_id = c.id
    ),
    updated_at = now()
  where c.id = p_campaign_id and c.account_id = p_account_id;

  insert into public.lead_activities (lead_id, account_id, activity_type, description, metadata)
  select lead_id, p_account_id, 'autopilot_assigned', 'Lead assigned to Autopilot.',
         jsonb_build_object('campaign_id', p_campaign_id)
  from unnest(p_lead_ids) lead_id
  where exists (
    select 1 from public.autopilot_queue_items q
    where q.account_id = p_account_id and q.campaign_id = p_campaign_id and q.lead_id = lead_id
  );

  return v_inserted;
end;
$$;

revoke all on function public.enqueue_autopilot_leads(uuid, uuid, uuid[]) from public, anon;
grant execute on function public.enqueue_autopilot_leads(uuid, uuid, uuid[]) to authenticated, service_role;

create or replace function public.claim_autopilot_queue_items(
  p_account_id uuid,
  p_limit integer default 1
)
returns setof public.autopilot_queue_items
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with candidates as (
    select q.id
    from public.autopilot_queue_items q
    join public.lead_campaigns c on c.id = q.campaign_id and c.account_id = q.account_id
    where q.account_id = p_account_id
      and q.status in ('queued', 'needs_revision')
      and c.status = 'active'
      and c.autopilot_enabled = true
    order by q.priority, q.created_at
    limit greatest(1, least(coalesce(p_limit, 1), 20))
    for update of q skip locked
  )
  update public.autopilot_queue_items q
  set status = 'researching',
      stage = 'research',
      attempts = q.attempts + 1,
      claimed_at = now(),
      claimed_by = auth.uid(),
      last_error = null
  from candidates
  where q.id = candidates.id
  returning q.*;
end;
$$;

revoke all on function public.claim_autopilot_queue_items(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_autopilot_queue_items(uuid, integer) to service_role;
