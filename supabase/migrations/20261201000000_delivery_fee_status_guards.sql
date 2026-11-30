-- Delivery fee confirmation and delivery-status guards.
-- Forward migration; do not edit previously applied migrations.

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
