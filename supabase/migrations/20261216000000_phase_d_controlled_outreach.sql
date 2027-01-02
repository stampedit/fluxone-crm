-- FluxOne 2.0 Phase D: controlled sending, approval integrity, suppression,
-- reply synchronization, and configurable human-approved follow-ups.
-- Additive only; no sending is activated by this migration.

alter table public.lead_campaigns
  add column if not exists follow_up_intervals_business_days integer[] not null default '{3,7}',
  add column if not exists max_follow_ups integer not null default 2;

alter table public.lead_campaigns drop constraint if exists lead_campaigns_max_follow_ups_check;
alter table public.lead_campaigns add constraint lead_campaigns_max_follow_ups_check
  check (max_follow_ups between 0 and 5) not valid;

alter table public.lead_messages
  add column if not exists campaign_id uuid references public.lead_campaigns(id) on delete set null,
  add column if not exists parent_message_id uuid references public.lead_messages(id) on delete set null,
  add column if not exists follow_up_number integer not null default 0,
  add column if not exists requires_approval boolean not null default true,
  add column if not exists approval_fingerprint text;

alter table public.lead_messages drop constraint if exists lead_messages_status_check;
alter table public.lead_messages add constraint lead_messages_status_check
  check (status in (
    'draft', 'approved', 'queued', 'scheduled', 'sending', 'provider_accepted',
    'delivery_uncertain', 'sent', 'failed', 'received', 'cancelled'
  )) not valid;

alter table public.lead_messages drop constraint if exists lead_messages_follow_up_number_check;
alter table public.lead_messages add constraint lead_messages_follow_up_number_check
  check (follow_up_number >= 0 and follow_up_number <= 5) not valid;

create index if not exists lead_messages_campaign_status_idx
  on public.lead_messages(account_id, campaign_id, status);
create index if not exists lead_messages_parent_idx
  on public.lead_messages(parent_message_id);
create unique index if not exists lead_messages_follow_up_unique_idx
  on public.lead_messages(account_id, parent_message_id, follow_up_number)
  where parent_message_id is not null;

create or replace function public.lead_message_material_fingerprint(m public.lead_messages)
returns text
language sql
immutable
set search_path = ''
as $$
  select md5(concat_ws(chr(31),
    coalesce(m.lead_id::text, ''),
    coalesce(m.campaign_id::text, ''),
    coalesce(m.parent_message_id::text, ''),
    coalesce(m.follow_up_number::text, ''),
    coalesce(m.recipient_email, ''),
    coalesce(m.sender_email, ''),
    coalesce(m.subject, ''),
    coalesce(m.body, ''),
    coalesce(m.html_body, ''),
    coalesce(m.attachments_metadata::text, '[]'),
    coalesce(m.direction, 'outbound')
  ));
$$;

create or replace function public.lead_messages_approval_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  material_changed boolean := false;
begin
  if tg_op = 'UPDATE' then
    material_changed := (
      old.lead_id is distinct from new.lead_id
      or old.campaign_id is distinct from new.campaign_id
      or old.parent_message_id is distinct from new.parent_message_id
      or old.follow_up_number is distinct from new.follow_up_number
      or old.recipient_email is distinct from new.recipient_email
      or old.sender_email is distinct from new.sender_email
      or old.subject is distinct from new.subject
      or old.body is distinct from new.body
      or old.html_body is distinct from new.html_body
      or old.attachments_metadata is distinct from new.attachments_metadata
      or old.direction is distinct from new.direction
    );

    if old.status = 'approved' and material_changed then
      new.status := 'draft';
      new.approved_at := null;
      new.approved_by := null;
      new.send_attempt_id := null;
      new.provider_attempted_at := null;
      new.provider_accepted_at := null;
      new.error := 'Approval was invalidated because material sending details changed.';
    end if;
  end if;

  if new.status = 'draft' then
    new.approved_at := null;
    new.approved_by := null;
    new.approval_fingerprint := null;
  elsif new.status = 'approved' then
    if new.approved_by is null then
      if auth.uid() is not null then
        new.approved_by := auth.uid();
      else
        raise exception 'Approved messages require an approving user' using errcode = '23502';
      end if;
    end if;
    if new.approved_at is null then
      new.approved_at := now();
    end if;
    new.approval_fingerprint := public.lead_message_material_fingerprint(new);
  elsif new.status in ('scheduled', 'queued') then
    new.approval_fingerprint := null;
  end if;

  return new;
end;
$$;

drop trigger if exists lead_messages_approval_integrity on public.lead_messages;
create trigger lead_messages_approval_integrity
  before insert or update on public.lead_messages
  for each row execute function public.lead_messages_approval_integrity();

create or replace function public.invalidate_parent_message_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_message_id uuid := coalesce(new.message_id, old.message_id);
begin
  update public.lead_messages
  set status = 'draft',
      approved_at = null,
      approved_by = null,
      approval_fingerprint = null,
      error = 'Approval was invalidated because attachments changed.',
      updated_at = now()
  where id = target_message_id
    and status = 'approved';
  return null;
end;
$$;

drop trigger if exists message_attachments_invalidate_approval on public.message_attachments;
create trigger message_attachments_invalidate_approval
  after insert or update or delete on public.message_attachments
  for each row execute function public.invalidate_parent_message_approval();

create or replace function public.lead_messages_phase_d_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.campaign_id is not null and not exists (
    select 1 from public.lead_campaigns c
    where c.id = new.campaign_id and c.account_id = new.account_id
  ) then
    raise exception 'Message campaign must belong to the same account' using errcode = '23503';
  end if;

  if new.parent_message_id is not null and not exists (
    select 1 from public.lead_messages parent
    where parent.id = new.parent_message_id and parent.account_id = new.account_id
  ) then
    raise exception 'Parent message must belong to the same account' using errcode = '23503';
  end if;

  return new;
end;
$$;

drop trigger if exists lead_messages_phase_d_integrity on public.lead_messages;
create trigger lead_messages_phase_d_integrity
  before insert or update on public.lead_messages
  for each row execute function public.lead_messages_phase_d_integrity();

create table if not exists public.contact_suppressions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete set null,
  email text not null,
  reason text not null default 'opt_out',
  source text not null default 'manual',
  suppressed_at timestamptz not null default now(),
  resolved_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, email),
  check (reason in ('opt_out', 'bounce', 'complaint', 'manual', 'wrong_contact')),
  check (source in ('manual', 'reply', 'provider', 'import'))
);

create index if not exists contact_suppressions_email_idx
  on public.contact_suppressions(account_id, lower(email));

alter table public.contact_suppressions enable row level security;
revoke all on public.contact_suppressions from anon;

create policy contact_suppressions_select on public.contact_suppressions for select to authenticated
  using (public.is_account_member(account_id, array['admin','operator']));
create policy contact_suppressions_insert on public.contact_suppressions for insert to authenticated
  with check (public.is_account_member(account_id, array['admin','operator']));
create policy contact_suppressions_update on public.contact_suppressions for update to authenticated
  using (public.is_account_member(account_id, array['admin','operator']))
  with check (public.is_account_member(account_id, array['admin','operator']));
create policy contact_suppressions_delete on public.contact_suppressions for delete to authenticated
  using (public.is_account_member(account_id, array['admin']));

create or replace function public.contact_suppressions_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.email := lower(trim(new.email));
  if new.lead_id is not null and not exists (
    select 1 from public.leads l
    where l.id = new.lead_id and l.account_id = new.account_id
  ) then
    raise exception 'Suppressed lead must belong to the same account' using errcode = '23503';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists contact_suppressions_integrity on public.contact_suppressions;
create trigger contact_suppressions_integrity
  before insert or update on public.contact_suppressions
  for each row execute function public.contact_suppressions_integrity();

create table if not exists public.outreach_replies (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete set null,
  campaign_id uuid references public.lead_campaigns(id) on delete set null,
  original_message_id uuid references public.lead_messages(id) on delete set null,
  mailbox_connection_id uuid references public.mailbox_connections(id) on delete set null,
  provider text not null default 'microsoft',
  provider_message_id text not null,
  conversation_id text,
  internet_message_id text,
  sender_email text not null,
  recipient_email text,
  subject text,
  body_preview text,
  received_at timestamptz not null,
  classification text not null default 'needs_human_review',
  disposition text not null default 'open',
  requires_attention boolean not null default true,
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  raw_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, provider, provider_message_id),
  check (classification in (
    'interested', 'requested_information', 'requested_walkthrough', 'wrong_contact',
    'not_interested', 'out_of_office', 'opt_out', 'delivery_failure', 'needs_human_review'
  )),
  check (disposition in ('open', 'resolved', 'ignored'))
);

create index if not exists outreach_replies_account_received_idx
  on public.outreach_replies(account_id, received_at desc);
create index if not exists outreach_replies_conversation_idx
  on public.outreach_replies(account_id, conversation_id);
create index if not exists outreach_replies_attention_idx
  on public.outreach_replies(account_id, requires_attention, disposition);

alter table public.outreach_replies enable row level security;
revoke all on public.outreach_replies from anon;

create policy outreach_replies_select on public.outreach_replies for select to authenticated
  using (public.is_account_member(account_id, array['admin','operator']));
create policy outreach_replies_update on public.outreach_replies for update to authenticated
  using (public.is_account_member(account_id, array['admin','operator']))
  with check (public.is_account_member(account_id, array['admin','operator']));

drop trigger if exists contact_suppressions_prevent_account_move on public.contact_suppressions;
create trigger contact_suppressions_prevent_account_move
  before update on public.contact_suppressions
  for each row execute function public.prevent_account_reassignment();

drop trigger if exists outreach_replies_prevent_account_move on public.outreach_replies;
create trigger outreach_replies_prevent_account_move
  before update on public.outreach_replies
  for each row execute function public.prevent_account_reassignment();

create or replace function public.outreach_replies_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.sender_email := lower(trim(new.sender_email));
  if new.recipient_email is not null then new.recipient_email := lower(trim(new.recipient_email)); end if;

  if new.lead_id is not null and not exists (
    select 1 from public.leads l where l.id = new.lead_id and l.account_id = new.account_id
  ) then
    raise exception 'Reply lead must belong to the same account' using errcode = '23503';
  end if;
  if new.campaign_id is not null and not exists (
    select 1 from public.lead_campaigns c where c.id = new.campaign_id and c.account_id = new.account_id
  ) then
    raise exception 'Reply campaign must belong to the same account' using errcode = '23503';
  end if;
  if new.original_message_id is not null and not exists (
    select 1 from public.lead_messages m where m.id = new.original_message_id and m.account_id = new.account_id
  ) then
    raise exception 'Original message must belong to the same account' using errcode = '23503';
  end if;
  if new.mailbox_connection_id is not null and not exists (
    select 1 from public.mailbox_connections c where c.id = new.mailbox_connection_id and c.account_id = new.account_id
  ) then
    raise exception 'Mailbox connection must belong to the same account' using errcode = '23503';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists outreach_replies_integrity on public.outreach_replies;
create trigger outreach_replies_integrity
  before insert or update on public.outreach_replies
  for each row execute function public.outreach_replies_integrity();

drop function if exists public.claim_outreach_message(uuid, uuid, uuid, uuid, text);
create function public.claim_outreach_message(
  p_account_id uuid,
  p_message_id uuid,
  p_attempt_id uuid,
  p_user_id uuid,
  p_provider text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.lead_messages;
  v_daily_limit integer := 10;
  v_used integer := 0;
begin
  select * into v_message
  from public.lead_messages m
  where m.id = p_message_id and m.account_id = p_account_id
  for update;

  if not found then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtext(p_account_id::text || ':' || coalesce(v_message.campaign_id::text, 'account'))::bigint);

  if v_message.status <> 'approved'
     or v_message.approved_at is null
     or v_message.approved_by is null
     or v_message.approval_fingerprint is null
     or v_message.approval_fingerprint <> public.lead_message_material_fingerprint(v_message)
     or v_message.sent_at is not null
     or v_message.provider_attempted_at is not null then
    return null;
  end if;

  if exists (
    select 1 from public.contact_suppressions s
    where s.account_id = p_account_id
      and s.resolved_at is null
      and lower(s.email) = lower(coalesce(v_message.recipient_email, ''))
  ) then
    return null;
  end if;

  if v_message.campaign_id is not null then
    select c.daily_send_limit into v_daily_limit
    from public.lead_campaigns c
    where c.id = v_message.campaign_id
      and c.account_id = p_account_id
      and c.status = 'active'
      and c.autopilot_enabled = true;
    if v_daily_limit is null then
      return null;
    end if;

    select count(*) into v_used
    from public.lead_messages sent
    where sent.account_id = p_account_id
      and sent.campaign_id = v_message.campaign_id
      and (
        sent.provider_attempted_at::date = current_date
        or sent.provider_accepted_at::date = current_date
      );
  else
    select count(*) into v_used
    from public.lead_messages sent
    where sent.account_id = p_account_id
      and (
        sent.provider_attempted_at::date = current_date
        or sent.provider_accepted_at::date = current_date
      );
  end if;

  if v_used >= greatest(1, coalesce(v_daily_limit, 10)) then
    return null;
  end if;

  update public.lead_messages
  set status = 'sending',
      provider = p_provider,
      send_attempt_id = p_attempt_id,
      provider_attempted_at = now(),
      provider_accepted_at = null,
      sent_by = p_user_id,
      error = null,
      updated_at = now()
  where id = p_message_id
    and account_id = p_account_id
  returning * into v_message;

  return to_jsonb(v_message);
end;
$$;

revoke all on function public.claim_outreach_message(uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_outreach_message(uuid, uuid, uuid, uuid, text) to service_role;

-- Creating an approved message with attachments must not invalidate its own
-- initial approval. Attachments are inserted while the row is still a draft,
-- then the approval is applied once the complete material message exists.
create or replace function public.create_message_with_attachments(
  p_message jsonb,
  p_attachments jsonb default '[]'::jsonb
)
returns public.lead_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := nullif(p_message ->> 'account_id', '')::uuid;
  v_lead uuid := nullif(p_message ->> 'lead_id', '')::uuid;
  v_status text := coalesce(p_message ->> 'status', 'draft');
  v_provider text := coalesce(p_message ->> 'provider', 'pending');
  v_row public.lead_messages%rowtype;
  v_attachment jsonb;
  v_metadata jsonb := '[]'::jsonb;
begin
  if v_account is null or not public.is_account_member(v_account, array['admin', 'operator']) then
    raise exception 'You do not have access to that workspace' using errcode = '42501';
  end if;
  if v_status not in ('draft', 'approved', 'scheduled') then
    raise exception 'Message status cannot be created directly' using errcode = '22023';
  end if;
  if v_provider not in ('pending', 'manual') then
    raise exception 'Message provider cannot be set by the browser' using errcode = '22023';
  end if;
  if jsonb_typeof(p_attachments) is distinct from 'array' then
    raise exception 'Attachments must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_attachments) > 5 then
    raise exception 'Too many attachments' using errcode = '22023';
  end if;
  if v_lead is not null and not exists (
    select 1 from public.leads l where l.id = v_lead and l.account_id = v_account
  ) then
    raise exception 'Message lead must belong to the same account' using errcode = '23503';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'filename', item ->> 'filename',
    'contentType', item ->> 'content_type',
    'size', (item ->> 'size_bytes')::integer
  )), '[]'::jsonb)
    into v_metadata
    from jsonb_array_elements(p_attachments) item;

  insert into public.lead_messages (
    lead_id, account_id, campaign_id, parent_message_id, follow_up_number,
    requires_approval, subject, body, template_id, status,
    recipient_email, sender_email, direction, provider, html_body,
    attachments_metadata, scheduled_for, approved_at, approved_by,
    created_by, created_at, updated_at
  ) values (
    v_lead,
    v_account,
    nullif(p_message ->> 'campaign_id', '')::uuid,
    nullif(p_message ->> 'parent_message_id', '')::uuid,
    coalesce(nullif(p_message ->> 'follow_up_number', '')::integer, 0),
    coalesce(nullif(p_message ->> 'requires_approval', '')::boolean, true),
    coalesce(p_message ->> 'subject', ''),
    coalesce(p_message ->> 'body', ''),
    coalesce(p_message ->> 'template_id', 'custom'),
    case when v_status = 'approved' then 'draft' else v_status end,
    coalesce(p_message ->> 'recipient_email', ''),
    coalesce(p_message ->> 'sender_email', ''),
    'outbound',
    v_provider,
    nullif(p_message ->> 'html_body', ''),
    v_metadata,
    nullif(p_message ->> 'scheduled_for', '')::timestamptz,
    null,
    null,
    auth.uid(),
    now(),
    now()
  ) returning * into v_row;

  for v_attachment in select value from jsonb_array_elements(p_attachments)
  loop
    insert into public.message_attachments (
      message_id, account_id, filename, content_type, size_bytes, content_base64
    ) values (
      v_row.id,
      v_account,
      coalesce(v_attachment ->> 'filename', ''),
      coalesce(v_attachment ->> 'content_type', ''),
      nullif(v_attachment ->> 'size_bytes', '')::integer,
      coalesce(v_attachment ->> 'content_base64', '')
    );
  end loop;

  if v_status = 'approved' then
    update public.lead_messages
    set status = 'approved', approved_at = now(), approved_by = auth.uid(), updated_at = now()
    where id = v_row.id
    returning * into v_row;
  end if;

  return v_row;
end;
$$;

revoke all on function public.create_message_with_attachments(jsonb, jsonb) from public, anon;
grant execute on function public.create_message_with_attachments(jsonb, jsonb) to authenticated;
