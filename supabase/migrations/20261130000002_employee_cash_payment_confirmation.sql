create or replace function public.list_employee_orders(p_auth_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orders jsonb;
begin
  if not exists (
    select 1
      from public.employee e
      join public.role r on r.role_id = e.role_id
     where e.auth_user_id = p_auth_user_id
       and lower(e.status) = 'active'
       and r.role_name in ('Owner', 'Staff')
  ) then
    raise exception 'You are not authorized to view orders.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(order_row order by order_row->>'createdAt' desc), '[]'::jsonb)
    into v_orders
    from (
      select jsonb_build_object(
        'source', 'supabase',
        'id', o.order_no,
        'orderId', o.order_id,
        'createdAt', o.order_datetime,
        'customer', jsonb_build_object('name', c.name, 'phone', c.contact_no, 'email', c.email),
        'orderType', o.order_type,
        'orderSource', o.order_source,
        'orderStatus', o.order_status,
        'status', o.order_status,
        'subtotal', o.subtotal,
        'deliveryFee', o.delivery_fee,
        'total', o.total_amount,
        'deliveryFeeConfirmed', o.delivery_fee_confirmed,
        'paymentId', p.payment_id,
        'paymentMethod', p.payment_method,
        'paymentStatus', p.payment_status,
        'paymentReference', p.reference_no,
        'cancellationStatus', o.cancellation_status,
        'cancellationRequestStatus', o.cancellation_status,
        'cancellationRequestedAt', o.cancellation_requested_at,
        'cancellationDecidedAt', o.cancellation_decided_at,
        'cancellationRemarks', o.cancellation_remarks,
        'items', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', oi.order_item_id,
            'productId', oi.item_id,
            'menuItemId', oi.item_id,
            'name', oi.item_name_snapshot,
            'variantId', oi.variant_id,
            'variant', oi.variant_name_snapshot,
            'price', oi.unit_price,
            'finalUnitPrice', oi.unit_price,
            'quantity', oi.quantity,
            'notes', oi.notes,
            'selectedOptions', coalesce((select jsonb_agg(jsonb_build_object('optionId', oio.option_id, 'name', oio.option_name_snapshot, 'label', oio.option_name_snapshot, 'extraPrice', oio.extra_price_snapshot, 'quantity', oio.quantity) order by oio.order_item_option_id) from public.order_item_option oio where oio.order_item_id = oi.order_item_id), '[]'::jsonb),
            'details', coalesce((select jsonb_agg(oio.option_name_snapshot order by oio.order_item_option_id) from public.order_item_option oio where oio.order_item_id = oi.order_item_id), '[]'::jsonb)
          ) order by oi.order_item_id)
          from public.order_item oi where oi.order_id = o.order_id
        ), '[]'::jsonb),
        'deliveryAddress', case when d.delivery_id is null then null else jsonb_build_object('label', 'Delivery', 'formatted', d.address, 'street', d.address, 'recipientName', d.recipient_name, 'recipientContact', d.recipient_contact) end,
        'deliveryStatus', d.delivery_status
      ) as order_row
      from public.orders o
      join public.customer c on c.customer_id = o.customer_id
      left join lateral (
        select p.payment_id, p.payment_method, p.payment_status, p.reference_no
          from public.payment p
         where p.order_id = o.order_id
         order by p.created_at desc nulls last, p.payment_id desc
         limit 1
      ) p on true
      left join public.delivery d on d.order_id = o.order_id
    ) rows;
  return v_orders;
end;
$$;

create or replace function public.mark_employee_cash_payment_paid(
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
  v_employee_id uuid;
  v_order public.orders%rowtype;
  v_payment public.payment%rowtype;
  v_latest_payment_id uuid;
begin
  if p_auth_user_id is null or p_order_id is null or p_payment_id is null then
    raise exception 'Authentication and payment are required.' using errcode = '42501';
  end if;

  select e.employee_id
    into v_employee_id
    from public.employee e
    join public.role r on r.role_id = e.role_id
   where e.auth_user_id = p_auth_user_id
     and lower(e.status) = 'active'
     and r.role_name in ('Owner', 'Staff');
  if v_employee_id is null then
    raise exception 'You are not authorized to confirm cash payments.' using errcode = '42501';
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
    raise exception 'This order cannot accept a payment confirmation.' using errcode = '55000';
  end if;
  if v_order.order_type = 'Delivery' and v_order.delivery_fee_confirmed is not true then
    raise exception 'The delivery fee must be confirmed before confirming payment.' using errcode = '55000';
  end if;
  if exists (
    select 1
      from public.payment p
     where p.order_id = p_order_id
       and p.payment_status = 'Paid'
  ) then
    raise exception 'This order has already been paid.' using errcode = '55000';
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
  if v_payment.payment_method <> 'Cash' or v_payment.payment_status <> 'Unpaid' then
    raise exception 'Only the latest unpaid Cash payment can be confirmed.' using errcode = '55000';
  end if;

  select p.payment_id
    into v_latest_payment_id
    from public.payment p
   where p.order_id = p_order_id
   order by p.created_at desc nulls last, p.payment_id desc
   limit 1;
  if v_latest_payment_id is distinct from p_payment_id then
    raise exception 'Only the latest unpaid Cash payment can be confirmed.' using errcode = '55000';
  end if;

  update public.payment
     set payment_status = 'Paid',
         paid_at = now(),
         received_by = v_employee_id
   where payment_id = p_payment_id
     and order_id = p_order_id
     and payment_method = 'Cash'
     and payment_status = 'Unpaid';
  if not found then
    raise exception 'The cash payment could not be confirmed.' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'orderId', p_order_id,
    'paymentId', p_payment_id,
    'paymentMethod', 'Cash',
    'paymentStatus', 'Paid',
    'amount', v_payment.amount,
    'receivedBy', v_employee_id
  );
end;
$$;

revoke all on function public.mark_employee_cash_payment_paid(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.mark_employee_cash_payment_paid(uuid, uuid, uuid) to service_role;
