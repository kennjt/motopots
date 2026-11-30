alter table public.orders
  add column if not exists completed_at timestamptz;

create or replace function public.set_order_status(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_order_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current_status text;
  v_order_type text;
  v_delivery_fee_confirmed boolean;
  v_completed_at timestamptz;
begin
  if p_auth_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if p_order_id is null or p_order_status is null then
    raise exception 'A valid order status is required.' using errcode = '22023';
  end if;
  if p_order_status not in ('Pending', 'Pending Confirmation', 'Preparing', 'Ready for Pickup', 'Completed', 'Cancelled') then
    raise exception 'That order status is not supported.' using errcode = '22023';
  end if;
  if not exists (
    select 1
      from public.employee e
      join public.role r on r.role_id = e.role_id
     where e.auth_user_id = p_auth_user_id
       and lower(e.status) = 'active'
       and r.role_name in ('Owner', 'Staff')
  ) then
    raise exception 'You are not authorized to update order status.' using errcode = '42501';
  end if;

  select o.order_status, o.order_type, o.delivery_fee_confirmed, o.completed_at
    into v_current_status, v_order_type, v_delivery_fee_confirmed, v_completed_at
    from public.orders o
   where o.order_id = p_order_id
   for update;
  if not found then
    raise exception 'The order could not be found.' using errcode = 'P0002';
  end if;
  if v_current_status = p_order_status then
    raise exception 'The order already has that status.' using errcode = '55000';
  end if;
  if p_order_status = 'Preparing'
     and v_order_type = 'Delivery'
     and v_delivery_fee_confirmed is not true then
    raise exception 'Set and confirm the delivery fee before preparing this order.' using errcode = '55000';
  end if;

  if not (
    (v_current_status = 'Pending' and p_order_status in ('Pending Confirmation', 'Cancelled'))
    or (v_current_status = 'Pending Confirmation' and p_order_status in ('Preparing', 'Cancelled'))
    or (v_current_status = 'Preparing' and p_order_status in ('Ready for Pickup', 'Completed', 'Cancelled'))
    or (v_current_status = 'Ready for Pickup' and p_order_status = 'Completed')
  ) then
    raise exception 'That order status transition is not allowed.' using errcode = '55000';
  end if;

  if p_order_status = 'Completed' and v_completed_at is null then
    v_completed_at := now();
  end if;

  update public.orders
     set order_status = p_order_status,
         completed_at = v_completed_at
   where order_id = p_order_id;

  return jsonb_build_object(
    'orderId', p_order_id,
    'orderStatus', p_order_status,
    'completedAt', v_completed_at
  );
end;
$$;

revoke all on function public.set_order_status(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_order_status(uuid, uuid, text) to service_role;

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
  ) then raise exception 'You are not authorized to view orders.' using errcode = '42501'; end if;

  select coalesce(jsonb_agg(order_row order by order_row->>'createdAt' desc), '[]'::jsonb)
    into v_orders
    from (
      select jsonb_build_object(
        'source', 'supabase',
        'id', o.order_no,
        'orderId', o.order_id,
        'createdAt', o.order_datetime,
        'completedAt', o.completed_at,
        'customer', jsonb_build_object('name', c.name, 'phone', c.contact_no, 'email', c.email),
        'orderType', o.order_type,
        'orderSource', o.order_source,
        'orderStatus', o.order_status,
        'status', o.order_status,
        'subtotal', o.subtotal,
        'deliveryFee', o.delivery_fee,
        'total', o.total_amount,
        'deliveryFeeConfirmed', o.delivery_fee_confirmed,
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
        select p.payment_method, p.payment_status, p.reference_no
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

revoke all on function public.list_employee_orders(uuid) from public, anon, authenticated;
grant execute on function public.list_employee_orders(uuid) to service_role;
