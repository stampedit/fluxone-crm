alter table public.lead_messages
  add column if not exists reply_to_internet_message_id text;

alter table public.outreach_replies
  add column if not exists body_text text;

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
    conversation_id, reply_to_internet_message_id, created_by, created_at, updated_at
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
    nullif(p_message ->> 'conversation_id', ''),
    nullif(p_message ->> 'reply_to_internet_message_id', ''),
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
