create or replace function public.list_employee_payment_reviews(
  p_auth_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reviews jsonb;
begin
  if p_auth_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if not exists (
    select 1
      from public.employee e
      join public.role r on r.role_id = e.role_id
     where e.auth_user_id = p_auth_user_id
       and lower(e.status) = 'active'
       and r.role_name in ('Owner', 'Staff')
  ) then
    raise exception 'You are not authorized to review payments.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(review_row order by review_row->>'submittedAt' desc), '[]'::jsonb)
    into v_reviews
    from (
      select jsonb_build_object(
        'orderId', o.order_id,
        'orderNo', o.order_no,
        'orderType', o.order_type,
        'orderStatus', o.order_status,
        'customer', jsonb_build_object('name', c.name, 'phone', c.contact_no, 'email', c.email),
        'paymentId', p.payment_id,
        'paymentMethod', p.payment_method,
        'paymentStatus', p.payment_status,
        'amount', p.amount,
        'referenceNumber', p.reference_no,
        'submittedAt', p.created_at,
        'proofPathAvailable', p.proof_path is not null,
        'deliveryFeeConfirmed', o.delivery_fee_confirmed,
        'deliveryAddress', case when d.delivery_id is null then null else jsonb_build_object('formatted', d.address, 'recipientName', d.recipient_name, 'recipientContact', d.recipient_contact) end
      ) as review_row
        from public.payment p
        join public.orders o on o.order_id = p.order_id
        join public.customer c on c.customer_id = o.customer_id
        left join public.delivery d on d.order_id = o.order_id
       where p.payment_method = 'GCash'
         and p.payment_status = 'Pending Verification'
    ) rows;
  return v_reviews;
end;
$$;

create or replace function public.get_employee_payment_proof(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_payment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_proof_path text;
  v_payment_status text;
  v_customer_auth_user_id uuid;
begin
  if p_auth_user_id is null or p_order_id is null or p_payment_id is null then
    raise exception 'Authentication and payment are required.' using errcode = '42501';
  end if;
  if not exists (
    select 1
      from public.employee e
      join public.role r on r.role_id = e.role_id
     where e.auth_user_id = p_auth_user_id
       and lower(e.status) = 'active'
       and r.role_name in ('Owner', 'Staff')
  ) then
    raise exception 'You are not authorized to view payment proof.' using errcode = '42501';
  end if;

  select p.proof_path, p.payment_status, c.auth_user_id
    into v_proof_path, v_payment_status, v_customer_auth_user_id
    from public.payment p
    join public.orders o on o.order_id = p.order_id
    join public.customer c on c.customer_id = o.customer_id
   where p.payment_id = p_payment_id
     and p.order_id = p_order_id
     and p.payment_method = 'GCash';
  if not found or v_proof_path is null or v_customer_auth_user_id is null then
    raise exception 'The payment proof could not be found.' using errcode = 'P0002';
  end if;
  if v_proof_path !~ (
       '^' || v_customer_auth_user_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$'
     )
     or not exists (
       select 1
         from storage.objects so
        where so.bucket_id = 'payment-proofs'
          and so.name = v_proof_path
          and so.owner_id = v_customer_auth_user_id::text
     ) then
    raise exception 'The payment proof could not be verified.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'paymentId', p_payment_id,
    'paymentStatus', v_payment_status,
    'proofPath', v_proof_path
  );
end;
$$;

create or replace function public.resolve_employee_gcash_payment(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_payment_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_payment public.payment%rowtype;
  v_latest_payment_id uuid;
  v_new_status text;
begin
  if p_auth_user_id is null or p_order_id is null or p_payment_id is null then
    raise exception 'Authentication and payment are required.' using errcode = '42501';
  end if;
  if p_decision not in ('approve', 'reject') then
    raise exception 'The payment decision is invalid.' using errcode = '22023';
  end if;
  if not exists (
    select 1
      from public.employee e
      join public.role r on r.role_id = e.role_id
     where e.auth_user_id = p_auth_user_id
       and lower(e.status) = 'active'
       and r.role_name in ('Owner', 'Staff')
  ) then
    raise exception 'You are not authorized to review payments.' using errcode = '42501';
  end if;

  select o.*
    into v_order
    from public.orders o
   where o.order_id = p_order_id
   for update;
  if not found then
    raise exception 'The order could not be found.' using errcode = 'P0002';
  end if;
  if v_order.order_status in ('Completed', 'Cancelled', 'Cancellation Requested') then
    raise exception 'This order cannot accept a payment decision.' using errcode = '55000';
  end if;
  if v_order.order_type = 'Delivery' and v_order.delivery_fee_confirmed is not true then
    raise exception 'The delivery fee must be confirmed before verifying payment.' using errcode = '55000';
  end if;

  select p.*
    into v_payment
    from public.payment p
   where p.payment_id = p_payment_id
     and p.order_id = p_order_id
   for update;
  if not found then
    raise exception 'The payment does not belong to the specified order.' using errcode = '42501';
  end if;
  if v_payment.payment_method <> 'GCash' then
    raise exception 'Only GCash payments can be verified here.' using errcode = '22023';
  end if;
  if v_payment.payment_status <> 'Pending Verification' then
    raise exception 'Only pending GCash payments can be decided.' using errcode = '55000';
  end if;
  if exists (
    select 1
      from public.payment p
     where p.order_id = p_order_id
       and p.payment_status = 'Paid'
  ) then
    raise exception 'This order has already been paid.' using errcode = '55000';
  end if;

  select p.payment_id
    into v_latest_payment_id
    from public.payment p
   where p.order_id = p_order_id
   order by p.created_at desc nulls last, p.payment_id desc
   limit 1;
  if v_latest_payment_id is distinct from p_payment_id then
    raise exception 'This payment attempt is no longer the latest eligible attempt.' using errcode = '55000';
  end if;

  v_new_status := case when p_decision = 'approve' then 'Paid' else 'Rejected' end;
  update public.payment
     set payment_status = v_new_status
   where payment_id = p_payment_id
     and order_id = p_order_id
     and payment_status = 'Pending Verification';
  if not found then
    raise exception 'The payment decision could not be saved.' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'orderId', p_order_id,
    'paymentId', p_payment_id,
    'paymentStatus', v_new_status,
    'paymentReference', v_payment.reference_no,
    'amount', v_payment.amount
  );
end;
$$;

revoke all on function public.list_employee_payment_reviews(uuid) from public, anon, authenticated;
revoke all on function public.get_employee_payment_proof(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.resolve_employee_gcash_payment(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.list_employee_payment_reviews(uuid) to service_role;
grant execute on function public.get_employee_payment_proof(uuid, uuid, uuid) to service_role;
grant execute on function public.resolve_employee_gcash_payment(uuid, uuid, uuid, text) to service_role;
