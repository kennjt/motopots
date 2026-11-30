-- Disposable local-only baseline. Do not run against production.
-- Requires a local Supabase Auth schema and standard Supabase roles.

create extension if not exists pgcrypto;

create table public.role (
  role_id uuid primary key default gen_random_uuid(),
  role_name text not null unique
);

create table public.employee (
  employee_id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id),
  role_id uuid not null references public.role(role_id),
  status text not null
);

create table public.orders (
  order_id uuid primary key default gen_random_uuid(),
  subtotal numeric not null default 0,
  delivery_fee numeric not null default 0,
  total_amount numeric not null default 0,
  order_type text not null,
  order_status text not null default 'Pending',
  delivery_fee_confirmed boolean not null default false
);

create table public.delivery (
  delivery_id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(order_id),
  delivery_fee numeric not null default 0,
  delivery_status text not null default 'Pending',
  delivered_at timestamptz
);

create table public.payment (
  payment_id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(order_id),
  payment_method text not null,
  payment_status text not null,
  amount numeric not null default 0,
  reference_no text,
  proof_path text,
  client_submission_id uuid,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  received_by uuid references public.employee(employee_id)
);

create index payment_order_created_at_idx
  on public.payment(order_id, created_at, payment_id);

create table public.delivery_status_history (
  delivery_status_history_id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.delivery(delivery_id) on delete cascade,
  previous_status text,
  next_status text not null,
  changed_by uuid references public.employee(employee_id),
  changed_at timestamptz not null default now()
);

create unique index if not exists delivery_status_history_initial_key
  on public.delivery_status_history(delivery_id)
  where previous_status is null and changed_by is null;

create index delivery_status_history_delivery_changed_at_idx
  on public.delivery_status_history(delivery_id, changed_at, delivery_status_history_id);

alter table public.role enable row level security;
alter table public.employee enable row level security;
alter table public.orders enable row level security;
alter table public.delivery enable row level security;
alter table public.payment enable row level security;
alter table public.delivery_status_history enable row level security;

revoke all on table public.role, public.employee, public.orders, public.delivery,
  public.payment, public.delivery_status_history from public, anon, authenticated;
grant all on table public.role, public.employee, public.orders, public.delivery,
  public.payment, public.delivery_status_history to service_role;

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

revoke all on function public.record_delivery_status_history() from public, anon, authenticated;
grant execute on function public.record_delivery_status_history() to service_role;

-- Exact current target function body from migration 20261201000000.
create or replace function public.set_order_delivery_fee(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_delivery_fee numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subtotal numeric;
  v_order_type text;
  v_order_status text;
  v_delivery_id uuid;
  v_delivery_count integer;
  v_payment_id uuid;
  v_placeholder_count integer;
  v_updated_rows integer;
  v_total numeric;
begin
  if p_auth_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  if p_order_id is null
     or p_delivery_fee is null
     or p_delivery_fee < 0
     or p_delivery_fee = 'NaN'::numeric
     or p_delivery_fee = 'Infinity'::numeric
     or p_delivery_fee = '-Infinity'::numeric then
    raise exception 'A valid nonnegative delivery fee is required.' using errcode = '22023';
  end if;

  if not exists (
    select 1
      from public.employee e
      join public.role r on r.role_id = e.role_id
     where e.auth_user_id = p_auth_user_id
       and lower(e.status) = 'active'
       and r.role_name in ('Owner', 'Staff')
  ) then
    raise exception 'You are not authorized to update delivery fees.' using errcode = '42501';
  end if;

  select o.subtotal, o.order_type, o.order_status
    into v_subtotal, v_order_type, v_order_status
    from public.orders o
   where o.order_id = p_order_id
   for update;
  if not found then
    raise exception 'The order could not be found.' using errcode = 'P0002';
  end if;

  if v_order_type <> 'Delivery' then
    raise exception 'Delivery fees apply only to Delivery orders.' using errcode = '22023';
  end if;
  if v_order_status in ('Completed', 'Cancelled') then
    raise exception 'The delivery fee cannot be changed for a closed order.' using errcode = '55000';
  end if;

  if exists (
    select 1
      from public.orders o
     where o.order_id = p_order_id
       and o.delivery_fee_confirmed is true
  ) then
    raise exception 'The delivery fee has already been confirmed.' using errcode = '55000';
  end if;

  select count(*)
    into v_delivery_count
    from public.delivery d
   where d.order_id = p_order_id;
  if v_delivery_count <> 1 then
    raise exception 'The delivery record could not be found.' using errcode = 'P0002';
  end if;

  select d.delivery_id
    into v_delivery_id
    from public.delivery d
   where d.order_id = p_order_id
   for update;
  if v_delivery_id is null then
    raise exception 'The delivery record could not be locked.' using errcode = 'P0002';
  end if;

  if exists (
    select 1
      from public.payment p
     where p.order_id = p_order_id
       and p.payment_status = 'Paid'
  ) then
    raise exception 'The delivery fee cannot be changed after payment is marked Paid.' using errcode = '55000';
  end if;

  if exists (
    select 1
      from public.payment p
     where p.order_id = p_order_id
       and p.payment_method = 'GCash'
       and p.payment_status = 'Pending Verification'
  ) then
    raise exception 'The delivery fee cannot be changed while a GCash payment attempt is active.' using errcode = '55000';
  end if;

  select count(*)
    into v_placeholder_count
    from public.payment p
   where p.order_id = p_order_id
     and p.payment_status = 'Unpaid'
     and p.reference_no is null
     and p.proof_path is null
     and p.client_submission_id is null;
  if v_placeholder_count <> 1 then
    raise exception 'The initial payment placeholder is not eligible for delivery-fee confirmation.' using errcode = '55000';
  end if;

  select p.payment_id
    into v_payment_id
    from public.payment p
   where p.order_id = p_order_id
     and p.payment_status = 'Unpaid'
     and p.reference_no is null
     and p.proof_path is null
     and p.client_submission_id is null
   order by p.created_at desc nulls last, p.payment_id desc
   limit 1
   for update;

  v_total := coalesce(v_subtotal, 0) + p_delivery_fee;

  update public.delivery
     set delivery_fee = p_delivery_fee
   where delivery_id = v_delivery_id;
  get diagnostics v_updated_rows = row_count;
  if v_updated_rows <> 1 then
    raise exception 'The delivery fee could not be saved.' using errcode = '55000';
  end if;

  update public.payment
     set amount = v_total
   where payment_id = v_payment_id
     and payment_status = 'Unpaid';
  get diagnostics v_updated_rows = row_count;
  if v_updated_rows <> 1 then
    raise exception 'The initial payment placeholder could not be updated.' using errcode = '55000';
  end if;

  update public.orders
     set delivery_fee = p_delivery_fee,
         total_amount = v_total,
         delivery_fee_confirmed = true
   where order_id = p_order_id;
  get diagnostics v_updated_rows = row_count;
  if v_updated_rows <> 1 then
    raise exception 'The delivery fee confirmation could not be saved.' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'orderId', p_order_id,
    'deliveryFee', p_delivery_fee,
    'total', v_total,
    'deliveryFeeConfirmed', true
  );
end;
$$;

revoke all on function public.set_order_delivery_fee(uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.set_order_delivery_fee(uuid, uuid, numeric) to service_role;

-- Exact current target function body from migration 20261201000000.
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
  v_delivery_fee_confirmed boolean;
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

  select o.delivery_fee_confirmed
    into v_delivery_fee_confirmed
    from public.orders o
   where o.order_id = p_order_id
   for update;
  if not found then
    raise exception 'The delivery record could not be found.' using errcode = 'P0002';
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

  if v_previous_status = 'Pending'
     and p_delivery_status = 'Preparing'
     and v_delivery_fee_confirmed is not true then
    raise exception 'Confirm the delivery fee before preparing this order.' using errcode = '55000';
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

revoke all on function public.set_employee_delivery_status(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_employee_delivery_status(uuid, uuid, text) to service_role;
