-- FluxOne 2.0 Phase B hardening: protected mailbox credentials, durable send
-- lifecycle, transactional message attachments, and same-account FK integrity.

-- 1. Durable send lifecycle ---------------------------------------------------
alter table public.lead_messages
  add column if not exists send_attempt_id uuid,
  add column if not exists provider_attempted_at timestamptz,
  add column if not exists provider_accepted_at timestamptz;

alter table public.lead_messages drop constraint if exists lead_messages_status_check;
alter table public.lead_messages add constraint lead_messages_status_check
  check (status in (
    'draft', 'approved', 'queued', 'scheduled', 'sending',
    'provider_accepted', 'delivery_uncertain', 'sent', 'failed', 'received'
  ))
  not valid;

create index if not exists lead_messages_send_attempt_idx
  on public.lead_messages(account_id, send_attempt_id);
create index if not exists lead_messages_sending_idx
  on public.lead_messages(account_id, status, provider_attempted_at);

-- 2. Mailbox credential protection -------------------------------------------
-- Browser sessions may inspect safe connection metadata only. Token ciphertext is
-- readable exclusively through service-role server code, which bypasses RLS.
revoke all on public.mailbox_connections from authenticated;
grant select (
  id, account_id, provider, email, display_name, microsoft_user_id, tenant_id,
  access_token_expires_at, scopes, status, connected_by, last_error,
  last_sync_at, created_at, updated_at
) on public.mailbox_connections to authenticated;

create or replace view public.mailbox_connection_status
with (security_invoker = true) as
select id, account_id, provider, email, display_name, microsoft_user_id, tenant_id,
       access_token_expires_at, scopes, status, connected_by, last_error,
       last_sync_at, created_at, updated_at
from public.mailbox_connections;

revoke all on public.mailbox_connection_status from public, anon;
grant select on public.mailbox_connection_status to authenticated;

-- 3. Account rows cannot move between tenants ---------------------------------
create or replace function public.prevent_account_reassignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.account_id is distinct from old.account_id then
    raise exception 'Rows cannot be moved between accounts' using errcode = '42501';
  end if;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'leads', 'clients', 'jobs', 'employees', 'invoices', 'lead_messages',
    'email_templates', 'lead_campaigns', 'lead_activities', 'lead_groups',
    'mailbox_connections', 'message_attachments'
  ]
  loop
    execute format('drop trigger if exists %I_prevent_account_move on public.%I', t, t);
    execute format(
      'create trigger %I_prevent_account_move before update on public.%I
       for each row execute function public.prevent_account_reassignment()', t, t);
  end loop;
end $$;

-- 4. Referenced rows must belong to the same account --------------------------
create or replace function public.lead_messages_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.lead_id is not null and not exists (
    select 1 from public.leads l
    where l.id = new.lead_id and l.account_id = new.account_id
  ) then
    raise exception 'Message lead must belong to the same account' using errcode = '23503';
  end if;

  if new.created_by is not null and not exists (
    select 1 from public.account_members m
    where m.account_id = new.account_id and m.user_id = new.created_by and m.status = 'active'
  ) then
    raise exception 'Message creator must be an active member of the account' using errcode = '23503';
  end if;

  if new.approved_by is not null and not exists (
    select 1 from public.account_members m
    where m.account_id = new.account_id and m.user_id = new.approved_by and m.status = 'active'
  ) then
    raise exception 'Message approver must be an active member of the account' using errcode = '23503';
  end if;

  if new.sent_by is not null and not exists (
    select 1 from public.account_members m
    where m.account_id = new.account_id and m.user_id = new.sent_by and m.status = 'active'
  ) then
    raise exception 'Message sender must be an active member of the account' using errcode = '23503';
  end if;

  return new;
end;
$$;

drop trigger if exists lead_messages_integrity on public.lead_messages;
create trigger lead_messages_integrity
  before insert or update on public.lead_messages
  for each row execute function public.lead_messages_integrity();

create or replace function public.message_attachments_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.message_id is distinct from old.message_id then
    raise exception 'Attachments cannot be moved between messages' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.lead_messages m
    where m.id = new.message_id and m.account_id = new.account_id
  ) then
    raise exception 'Attachment message must belong to the same account' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists message_attachments_integrity on public.message_attachments;
create trigger message_attachments_integrity
  before insert or update on public.message_attachments
  for each row execute function public.message_attachments_integrity();

create or replace function public.lead_activities_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.lead_id is not null and not exists (
    select 1 from public.leads l
    where l.id = new.lead_id and l.account_id = new.account_id
  ) then
    raise exception 'Lead activity must belong to the same account' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists lead_activities_integrity on public.lead_activities;
create trigger lead_activities_integrity
  before insert or update on public.lead_activities
  for each row execute function public.lead_activities_integrity();

create or replace function public.lead_campaigns_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.template_id is not null and not exists (
    select 1 from public.email_templates t
    where t.id = new.template_id and t.account_id = new.account_id
  ) then
    raise exception 'Campaign template must belong to the same account' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists lead_campaigns_integrity on public.lead_campaigns;
create trigger lead_campaigns_integrity
  before insert or update on public.lead_campaigns
  for each row execute function public.lead_campaigns_integrity();

create or replace function public.leads_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.group_id is not null and not exists (
    select 1 from public.lead_groups g
    where g.id = new.group_id and g.account_id = new.account_id
  ) then
    raise exception 'Lead group must belong to the same account' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists leads_integrity on public.leads;
create trigger leads_integrity
  before insert or update on public.leads
  for each row execute function public.leads_integrity();

create or replace function public.jobs_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.employee_id is not null and not exists (
    select 1 from public.users u
    where u.id = new.employee_id and u.account_id = new.account_id
  ) then
    raise exception 'Scheduled employee must belong to the same account' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists jobs_integrity on public.jobs;
create trigger jobs_integrity
  before insert or update on public.jobs
  for each row execute function public.jobs_integrity();

create or replace function public.mailbox_connections_integrity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.connected_by is not null and not exists (
    select 1 from public.account_members m
    where m.account_id = new.account_id and m.user_id = new.connected_by and m.status = 'active'
  ) then
    raise exception 'Mailbox connector must be an active member of the account' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists mailbox_connections_integrity on public.mailbox_connections;
create trigger mailbox_connections_integrity
  before insert or update on public.mailbox_connections
  for each row execute function public.mailbox_connections_integrity();

-- Deferred validation records existing data problems without silently granting
-- access. New writes are still checked immediately by NOT VALID FK constraints.
alter table public.lead_messages drop constraint if exists lead_messages_account_id_fkey;
alter table public.lead_messages add constraint lead_messages_account_id_fkey
  foreign key (account_id) references public.accounts(id) on delete cascade not valid;
alter table public.email_templates drop constraint if exists email_templates_account_id_fkey;
alter table public.email_templates add constraint email_templates_account_id_fkey
  foreign key (account_id) references public.accounts(id) on delete cascade not valid;
alter table public.lead_campaigns drop constraint if exists lead_campaigns_account_id_fkey;
alter table public.lead_campaigns add constraint lead_campaigns_account_id_fkey
  foreign key (account_id) references public.accounts(id) on delete cascade not valid;
alter table public.lead_activities drop constraint if exists lead_activities_account_id_fkey;
alter table public.lead_activities add constraint lead_activities_account_id_fkey
  foreign key (account_id) references public.accounts(id) on delete cascade not valid;

-- 5. Transactional message + attachment persistence ---------------------------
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
    lead_id, account_id, subject, body, template_id, status,
    recipient_email, sender_email, direction, provider, html_body,
    attachments_metadata, scheduled_for, approved_at, approved_by,
    created_by, created_at, updated_at
  ) values (
    v_lead,
    v_account,
    coalesce(p_message ->> 'subject', ''),
    coalesce(p_message ->> 'body', ''),
    coalesce(p_message ->> 'template_id', 'custom'),
    v_status,
    coalesce(p_message ->> 'recipient_email', ''),
    coalesce(p_message ->> 'sender_email', ''),
    'outbound',
    v_provider,
    nullif(p_message ->> 'html_body', ''),
    v_metadata,
    nullif(p_message ->> 'scheduled_for', '')::timestamptz,
    case when v_status = 'approved' then now() else null end,
    case when v_status = 'approved' then auth.uid() else null end,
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

  return v_row;
end;
$$;

revoke all on function public.create_message_with_attachments(jsonb, jsonb) from public, anon;
grant execute on function public.create_message_with_attachments(jsonb, jsonb) to authenticated;

-- 6. Tighten browser-facing message and attachment policies -------------------
drop policy if exists lead_messages_insert on public.lead_messages;
drop policy if exists lead_messages_update on public.lead_messages;

create policy lead_messages_insert on public.lead_messages for insert to authenticated
  with check (
    public.is_account_member(account_id, array['admin','operator'])
    and status in ('draft', 'approved', 'scheduled')
    and coalesce(provider, 'pending') in ('pending', 'manual')
    and (lead_id is null or exists (
      select 1 from public.leads l where l.id = lead_id and l.account_id = lead_messages.account_id
    ))
    and sent_at is null
    and provider_message_id is null
    and send_attempt_id is null
    and provider_attempted_at is null
    and provider_accepted_at is null
  );

create policy lead_messages_update on public.lead_messages for update to authenticated
  using (
    public.is_account_member(account_id, array['admin','operator'])
    and status in ('draft', 'approved', 'scheduled')
    and coalesce(provider, 'pending') in ('pending', 'manual')
  )
  with check (
    public.is_account_member(account_id, array['admin','operator'])
    and status in ('draft', 'approved', 'scheduled')
    and coalesce(provider, 'pending') in ('pending', 'manual')
    and (lead_id is null or exists (
      select 1 from public.leads l where l.id = lead_id and l.account_id = lead_messages.account_id
    ))
    and sent_at is null
    and provider_message_id is null
    and send_attempt_id is null
    and provider_attempted_at is null
    and provider_accepted_at is null
  );

drop policy if exists message_attachments_select on public.message_attachments;
drop policy if exists message_attachments_insert on public.message_attachments;
drop policy if exists message_attachments_update on public.message_attachments;
drop policy if exists message_attachments_delete on public.message_attachments;

create policy message_attachments_select on public.message_attachments for select to authenticated
  using (
    public.is_account_member(account_id, array['admin','operator'])
    and exists (
      select 1 from public.lead_messages m
      where m.id = message_id and m.account_id = message_attachments.account_id
    )
  );
create policy message_attachments_insert on public.message_attachments for insert to authenticated
  with check (
    public.is_account_member(account_id, array['admin','operator'])
    and exists (
      select 1 from public.lead_messages m
      where m.id = message_id
        and m.account_id = message_attachments.account_id
        and m.status in ('draft', 'approved', 'scheduled')
    )
  );
create policy message_attachments_update on public.message_attachments for update to authenticated
  using (
    public.is_account_member(account_id, array['admin','operator'])
    and exists (
      select 1 from public.lead_messages m
      where m.id = message_id and m.account_id = message_attachments.account_id
    )
  )
  with check (
    public.is_account_member(account_id, array['admin','operator'])
    and exists (
      select 1 from public.lead_messages m
      where m.id = message_id and m.account_id = message_attachments.account_id
    )
  );
create policy message_attachments_delete on public.message_attachments for delete to authenticated
  using (
    public.is_account_member(account_id, array['admin'])
    and exists (
      select 1 from public.lead_messages m
      where m.id = message_id and m.account_id = message_attachments.account_id
    )
  );
