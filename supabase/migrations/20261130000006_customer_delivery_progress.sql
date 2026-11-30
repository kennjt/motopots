-- Customer delivery-progress history and completion timestamps.
-- Review and deploy manually; do not run from the app.

alter table public.delivery
  alter column delivery_status set default 'Pending';

alter table public.delivery
  add column if not exists delivered_at timestamptz;

create table if not exists public.delivery_status_history (
  delivery_status_history_id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.delivery(delivery_id) on delete cascade,
  previous_status text,
  next_status text not null,
  changed_by uuid references public.employee(employee_id),
  changed_at timestamptz not null default now()
);

alter table public.delivery_status_history enable row level security;
revoke all on table public.delivery_status_history from public, anon, authenticated;

alter table public.delivery_status_history
  alter column previous_status drop not null;

alter table public.delivery_status_history
  alter column changed_by drop not null;

create unique index if not exists delivery_status_history_initial_key
  on public.delivery_status_history (delivery_id)
  where previous_status is null and changed_by is null;

create or replace function public.record_delivery_status_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if lower(trim(coalesce(new.delivery_status, ''))) <> 'pending' then
    raise exception 'New deliveries must start with Pending status.' using errcode = '22023';
  end if;

  insert into public.delivery_status_history (
    delivery_id,
    previous_status,
    next_status,
    changed_by,
    changed_at
  ) values (
    new.delivery_id,
    null,
    'Pending',
    null,
    now()
  )
  on conflict do nothing;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
     where t.tgname = 'delivery_status_history_after_insert'
       and n.nspname = 'public'
       and c.relname = 'delivery'
       and not t.tgisinternal
  ) then
    create trigger delivery_status_history_after_insert
    after insert on public.delivery
    for each row
    execute function public.record_delivery_status_history();
  end if;
end;
$$;

create or replace function public.set_employee_delivery_status(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_delivery_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee_id uuid;
  v_delivery_id uuid;
  v_current_status text;
  v_previous_status text;
  v_delivered_at timestamptz;
begin
  if p_auth_user_id is null or p_order_id is null or p_delivery_status is null then
    raise exception 'Authentication, order, and delivery status are required.' using errcode = '22023';
  end if;

  select e.employee_id
    into v_employee_id
    from public.employee e
    join public.role r on r.role_id = e.role_id
   where e.auth_user_id = p_auth_user_id
     and lower(e.status) = 'active'
     and r.role_name in ('Owner', 'Staff');
  if v_employee_id is null then
    raise exception 'You are not authorized to update delivery status.' using errcode = '42501';
  end if;

  if p_delivery_status not in ('Pending', 'Preparing', 'Ready for Delivery', 'Out for Delivery', 'Delivered') then
    raise exception 'The delivery status is invalid.' using errcode = '22023';
  end if;

  select d.delivery_id, d.delivery_status, d.delivered_at
    into v_delivery_id, v_current_status, v_delivered_at
    from public.delivery d
   where d.order_id = p_order_id
   for update;
  if not found then
    raise exception 'The delivery record could not be found.' using errcode = 'P0002';
  end if;

  v_previous_status := case
    when lower(v_current_status) = 'pending' then 'Pending'
    else v_current_status
  end;

  if not (
    (v_previous_status = 'Pending' and p_delivery_status = 'Preparing')
    or (v_previous_status = 'Preparing' and p_delivery_status = 'Ready for Delivery')
    or (v_previous_status = 'Ready for Delivery' and p_delivery_status = 'Out for Delivery')
    or (v_previous_status = 'Out for Delivery' and p_delivery_status = 'Delivered')
  ) then
    raise exception 'That delivery status transition is not allowed.' using errcode = '55000';
  end if;

  if p_delivery_status = 'Delivered' and v_delivered_at is null then
    v_delivered_at := now();
  end if;

  update public.delivery
     set delivery_status = p_delivery_status,
         delivered_at = v_delivered_at
   where delivery_id = v_delivery_id;

  insert into public.delivery_status_history (
    delivery_id,
    previous_status,
    next_status,
    changed_by,
    changed_at
  ) values (
    v_delivery_id,
    v_previous_status,
    p_delivery_status,
    v_employee_id,
    now()
  );

  return jsonb_build_object(
    'orderId', p_order_id,
    'deliveryId', v_delivery_id,
    'deliveryStatus', p_delivery_status,
    'deliveredAt', v_delivered_at
  );
end;
$$;

revoke all on function public.record_delivery_status_history() from public, anon, authenticated;
revoke all on function public.set_employee_delivery_status(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.record_delivery_status_history() to service_role;
grant execute on function public.set_employee_delivery_status(uuid, uuid, text) to service_role;

create or replace function public.list_customer_delivery_history(
  p_auth_user_id uuid,
  p_order_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_history jsonb;
begin
  if p_auth_user_id is null or p_order_id is null then
    raise exception 'Authentication and order are required.' using errcode = '42501';
  end if;

  if not exists (
    select 1
      from public.orders o
      join public.customer c on c.customer_id = o.customer_id
      join public.delivery d on d.order_id = o.order_id
     where o.order_id = p_order_id
       and c.auth_user_id = p_auth_user_id
  ) then
    raise exception 'The delivery order could not be found.' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(history_row order by sort_changed_at, sort_history_id), '[]'::jsonb)
    into v_history
    from (
      select jsonb_build_object(
        'deliveryStatusHistoryId', h.delivery_status_history_id,
        'previousStatus', h.previous_status,
        'nextStatus', h.next_status,
        'changedAt', h.changed_at
      ) as history_row,
      h.changed_at as sort_changed_at,
      h.delivery_status_history_id as sort_history_id
        from public.delivery_status_history h
        join public.delivery d on d.delivery_id = h.delivery_id
        join public.orders o on o.order_id = d.order_id
        join public.customer c on c.customer_id = o.customer_id
       where o.order_id = p_order_id
         and c.auth_user_id = p_auth_user_id
    ) history_rows;

  return v_history;
end;
$$;

revoke all on function public.list_customer_delivery_history(uuid, uuid) from public, anon, authenticated;
grant execute on function public.list_customer_delivery_history(uuid, uuid) to service_role;
