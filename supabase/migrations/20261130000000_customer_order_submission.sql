-- Customer order submission backend. Review and deploy manually; do not run from the app.

alter table public.orders add column if not exists client_submission_id uuid;
alter table public.orders add column if not exists client_submission_hash text;
alter table public.payment add column if not exists proof_path text;
alter table public.payment add column if not exists client_submission_id uuid;
alter table public.payment add column if not exists client_submission_hash text;
alter table public.orders add column if not exists order_day date;
alter table public.orders add column if not exists delivery_fee_confirmed boolean not null default false;
alter table public.orders add column if not exists cancellation_status text;
alter table public.orders add column if not exists cancellation_requested_at timestamptz;
alter table public.orders add column if not exists cancellation_decided_at timestamptz;
alter table public.orders add column if not exists cancellation_decided_by uuid;
alter table public.orders add column if not exists cancellation_previous_status text;
alter table public.orders add column if not exists cancellation_remarks text;

update public.orders
set order_day = (order_datetime at time zone 'Asia/Manila')::date
where order_day is null;

alter table public.orders alter column order_day set not null;
alter table public.orders alter column order_status set default 'Pending';

-- The pre-existing global order-number constraint is expected to be named
-- orders_order_no_key. Verify that name against the live schema before deploy.
alter table public.orders drop constraint if exists orders_order_no_key;
drop index if exists public.orders_order_no_key;

create unique index if not exists orders_order_day_order_no_key
  on public.orders (order_day, order_no);

drop index if exists public.orders_client_submission_id_key;

create unique index if not exists orders_customer_submission_id_key
  on public.orders (customer_id, client_submission_id)
  where client_submission_id is not null;

create unique index if not exists payment_order_submission_id_key
  on public.payment (order_id, client_submission_id)
  where client_submission_id is not null;

create or replace function public.submit_customer_order(
  p_auth_user_id uuid,
  p_request jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_existing public.orders%rowtype;
  v_submission_id uuid;
  v_order_id uuid;
  v_order_no text;
  v_order_day date := (now() at time zone 'Asia/Manila')::date;
  v_order_type text := p_request->>'orderType';
  v_payment_method text := p_request->>'paymentMethod';
  v_payment_status text;
  v_delivery_fee numeric := 0;
  v_subtotal numeric := 0;
  v_item jsonb;
  v_option_id uuid;
  v_item_id uuid;
  v_variant_id uuid;
  v_order_item_id uuid;
  v_item_name text;
  v_variant_name text;
  v_variant_price numeric;
  v_item_quantity integer;
  v_item_options jsonb;
  v_item_notes text;
  v_option_total numeric;
  v_item_total numeric;
  v_option_name text;
  v_extra_price numeric;
  v_group_id uuid;
  v_selection_type text;
  v_required boolean;
  v_min integer;
  v_max integer;
  v_selected_count integer;
  v_address text;
  v_group record;
  v_existing_payment_status text;
  v_existing_payment_proof_path text;
  v_request_hash text;
  v_normalized_items jsonb;
begin
  if p_auth_user_id is null then raise exception 'Authentication is required.' using errcode = '42501'; end if;
  if coalesce(p_request->>'idempotencyKey', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then raise exception 'A valid idempotency key is required.' using errcode = '22023'; end if;
  if jsonb_typeof(p_request->'items') is distinct from 'array' then
  raise exception 'The order must contain at least one item.' using errcode = '22023';
end if;

if jsonb_array_length(p_request->'items') = 0 then
  raise exception 'The order must contain at least one item.' using errcode = '22023';
end if;
  if v_order_type not in ('Dine-in', 'Pickup', 'Delivery') then raise exception 'Invalid order type.' using errcode = '22023'; end if;
  if v_payment_method not in ('Cash', 'GCash') then raise exception 'Invalid payment method.' using errcode = '22023'; end if;
  if v_payment_method = 'GCash' and v_order_type <> 'Delivery' and coalesce(p_request->>'referenceNumber', '') !~ '^[A-Za-z0-9-]{6,40}$' then raise exception 'Invalid GCash reference number.' using errcode = '22023'; end if;
  if p_request->>'orderSource' is not null and p_request->>'orderSource' <> 'Customer' then raise exception 'Invalid order source.' using errcode = '22023'; end if;
  if p_request->>'orderStatus' is not null or p_request->>'paymentStatus' is not null or p_request->>'employeeId' is not null then
    raise exception 'Customers cannot provide managed order fields.' using errcode = '42501';
  end if;
  if v_order_type = 'Delivery' and jsonb_typeof(p_request->'deliveryAddress') <> 'object' then raise exception 'Delivery address is required.' using errcode = '22023'; end if;
  if v_order_type = 'Delivery' and (lower(trim(coalesce(p_request->'deliveryAddress'->>'province', ''))) <> 'camarines sur' or lower(trim(coalesce(p_request->'deliveryAddress'->>'city', ''))) <> 'sipocot') then raise exception 'Delivery is limited to Sipocot, Camarines Sur.' using errcode = '22023'; end if;
  if v_order_type = 'Delivery' and (coalesce(trim(p_request->'deliveryAddress'->>'recipientName'), '') = '' or coalesce(trim(p_request->'deliveryAddress'->>'recipientContact'), '') = '') then raise exception 'Delivery recipient details are required.' using errcode = '22023'; end if;
  if v_order_type = 'Delivery' and (coalesce(trim(p_request->>'referenceNumber'), '') <> '' or p_request->>'paymentProofPath' is not null) then
    raise exception 'Delivery GCash details can be submitted after the delivery fee is confirmed.' using errcode = '22023';
  end if;
  if v_payment_method = 'GCash' and v_order_type <> 'Delivery' and not (p_request ? 'paymentProofPath') then raise exception 'GCash proof is required.' using errcode = '22023'; end if;
  if v_payment_method = 'GCash' and v_order_type <> 'Delivery' and (p_request->>'paymentProofPath' is null or position(p_auth_user_id::text || '/' in p_request->>'paymentProofPath') <> 1 or position('..' in p_request->>'paymentProofPath') > 0) then raise exception 'Invalid payment-proof path.' using errcode = '42501'; end if;
  if v_payment_method = 'GCash' and v_order_type <> 'Delivery' and not exists (
    select 1
      from storage.objects so
     where so.bucket_id = 'payment-proofs'
       and so.name = p_request->>'paymentProofPath'
       and so.owner_id = p_auth_user_id::text
  ) then
    raise exception 'The payment proof could not be verified.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'menuItemId', value->>'menuItemId',
    'variantId', value->>'variantId',
    'optionIds', coalesce((select jsonb_agg(option_id order by option_id) from jsonb_array_elements_text(coalesce(value->'optionIds', '[]'::jsonb)) as options(option_id)), '[]'::jsonb),
    'quantity', value->>'quantity',
    'notes', coalesce(value->>'notes', '')
  ) order by ordinality), '[]'::jsonb)
  into v_normalized_items
  from jsonb_array_elements(p_request->'items') with ordinality as item(value, ordinality);
  v_request_hash := md5(jsonb_build_object(
    'orderType', v_order_type,
    'paymentMethod', v_payment_method,
    'referenceNumber', case when v_payment_method = 'GCash' then coalesce(p_request->>'referenceNumber', '') else '' end,
    'paymentProofPath', case when v_payment_method = 'GCash' then p_request->>'paymentProofPath' else '' end,
    'items', v_normalized_items,
    'deliveryAddress', case when v_order_type = 'Delivery' then jsonb_build_object(
      'houseNumber', p_request->'deliveryAddress'->>'houseNumber',
      'street', p_request->'deliveryAddress'->>'street',
      'subdivision', p_request->'deliveryAddress'->>'subdivision',
      'barangay', p_request->'deliveryAddress'->>'barangay',
      'city', p_request->'deliveryAddress'->>'city',
      'province', p_request->'deliveryAddress'->>'province',
      'region', p_request->'deliveryAddress'->>'region',
      'postalCode', p_request->'deliveryAddress'->>'postalCode',
      'recipientName', p_request->'deliveryAddress'->>'recipientName',
      'recipientContact', p_request->'deliveryAddress'->>'recipientContact'
    ) else null end
  )::text);

  select c.customer_id into v_customer_id from public.customer c where c.auth_user_id = p_auth_user_id;
  if v_customer_id is null then raise exception 'Customer profile could not be verified.' using errcode = '42501'; end if;
  v_submission_id := (p_request->>'idempotencyKey')::uuid;

  select * into v_existing from public.orders
  where customer_id = v_customer_id and client_submission_id = v_submission_id;
  if found then
    if v_existing.client_submission_hash is distinct from v_request_hash then raise exception 'This submission key is already associated with a different order request.' using errcode = '23505'; end if;
    select p.payment_status, p.proof_path into v_existing_payment_status, v_existing_payment_proof_path from public.payment p where p.order_id = v_existing.order_id order by p.created_at desc nulls last, p.payment_id desc limit 1;
    return jsonb_build_object('orderId', v_existing.order_id, 'orderNo', v_existing.order_no, 'orderStatus', v_existing.order_status, 'paymentStatus', v_existing_payment_status, 'subtotal', v_existing.subtotal, 'deliveryFee', v_existing.delivery_fee, 'total', v_existing.total_amount, 'deliveryFeeConfirmed', v_existing.delivery_fee_confirmed, 'paymentProofPath', v_existing_payment_proof_path, 'duplicate', true);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('motopots-order-no-' || v_order_day::text, 0));
  select coalesce(max((substring(o.order_no from 5))::bigint), 0) + 1 into v_item_quantity
  from public.orders o
  where o.order_day = v_order_day and left(o.order_no, 4) = to_char(v_order_day, 'MMDD') and substring(o.order_no from 5) ~ '^[0-9]+$';
  v_order_no := to_char(v_order_day, 'MMDD') || case
    when v_item_quantity < 100 then lpad(v_item_quantity::text, 2, '0')
    else v_item_quantity::text
  end;

  v_payment_status := case when v_payment_method = 'GCash' and v_order_type <> 'Delivery' then 'Pending Verification' else 'Unpaid' end;
  insert into public.orders (order_no, order_day, client_submission_id, client_submission_hash, customer_id, employee_id, order_type, order_source, order_status, subtotal, discount_amount, delivery_fee, total_amount, delivery_fee_confirmed)
  values (v_order_no, v_order_day, v_submission_id, v_request_hash, v_customer_id, null, v_order_type, 'Customer', 'Pending', 0, 0, v_delivery_fee, 0, false)
  returning order_id into v_order_id;

  for v_item in select value from jsonb_array_elements(p_request->'items') loop
    begin
      v_item_id := (v_item->>'menuItemId')::uuid;
      v_variant_id := (v_item->>'variantId')::uuid;
      v_item_quantity := (v_item->>'quantity')::integer;
    exception when invalid_text_representation then raise exception 'Invalid catalog ID or quantity.' using errcode = '22023'; end;
    if v_item_quantity is null or v_item_quantity < 1 or v_item_quantity > 99 then raise exception 'Invalid item quantity.' using errcode = '22023'; end if;

    select m.item_name into v_item_name from public.menu_item m where m.item_id = v_item_id and m.is_available;
    if v_item_name is null then raise exception 'A selected menu item is unavailable.' using errcode = '22023'; end if;
    select v.variant_name, v.price into v_variant_name, v_variant_price from public.item_variant v where v.variant_id = v_variant_id and v.item_id = v_item_id and v.is_available;
    if v_variant_name is null then raise exception 'A selected variant is unavailable.' using errcode = '22023'; end if;
    v_item_notes := nullif(trim(coalesce(v_item->>'notes', '')), '');
    insert into public.order_item (order_id, item_id, variant_id, item_name_snapshot, variant_name_snapshot, quantity, unit_price, notes)
    values (v_order_id, v_item_id, v_variant_id, v_item_name, v_variant_name, v_item_quantity, v_variant_price, v_item_notes)
    returning order_item_id into v_order_item_id;
    v_item_options := coalesce(v_item->'optionIds', '[]'::jsonb);
    if jsonb_typeof(v_item_options) <> 'array' then raise exception 'Invalid option selection.' using errcode = '22023'; end if;
    if (select count(*) from jsonb_array_elements(v_item_options)) <> (select count(distinct value::text) from jsonb_array_elements(v_item_options)) then raise exception 'An option was selected more than once.' using errcode = '22023'; end if;
    v_option_total := 0;
    for v_option_id in select value::text::uuid from jsonb_array_elements_text(v_item_options) loop
      select io.option_name, io.extra_price, og.option_group_id, og.selection_type, og.is_required, og.min_selections, og.max_selections
      into v_option_name, v_extra_price, v_group_id, v_selection_type, v_required, v_min, v_max
      from public.item_option io join public.option_group og on og.option_group_id = io.option_group_id
      where io.option_id = v_option_id and io.is_available and og.item_id = v_item_id;
      if v_option_name is null then raise exception 'A selected option is unavailable or invalid.' using errcode = '22023'; end if;
      v_option_total := v_option_total + v_extra_price;
      insert into public.order_item_option (order_item_id, option_id, option_name_snapshot, extra_price_snapshot, quantity)
      values (v_order_item_id, v_option_id, v_option_name, v_extra_price, 1);
    end loop;
    for v_group in select og.option_group_id, og.selection_type, og.is_required, og.min_selections, og.max_selections from public.option_group og where og.item_id = v_item_id loop
      select count(*) into v_selected_count from public.item_option io where io.option_group_id = v_group.option_group_id and io.option_id in (select value::text::uuid from jsonb_array_elements_text(v_item_options));
      v_min := coalesce(v_group.min_selections, case when v_group.is_required then 1 else 0 end);
      v_max := coalesce(v_group.max_selections, case when upper(v_group.selection_type) = 'SINGLE' then 1 else 2147483647 end);
      if v_selected_count < v_min or v_selected_count > v_max or (upper(v_group.selection_type) = 'SINGLE' and v_selected_count > 1) then raise exception 'Invalid option selection limits.' using errcode = '22023'; end if;
    end loop;
    v_item_total := (v_variant_price + v_option_total) * v_item_quantity;
    v_subtotal := v_subtotal + v_item_total;
  end loop;

  update public.orders set subtotal = v_subtotal, total_amount = v_subtotal where order_id = v_order_id;
  insert into public.payment (order_id, payment_method, amount, payment_status, reference_no, proof_path)
  values (
    v_order_id,
    v_payment_method,
    v_subtotal,
    v_payment_status,
    case when v_order_type = 'Delivery' then null else nullif(p_request->>'referenceNumber', '') end,
    case when v_order_type = 'Delivery' then null else nullif(p_request->>'paymentProofPath', '') end
  );
  if v_order_type = 'Delivery' then
    v_address := concat_ws(', ', p_request->'deliveryAddress'->>'houseNumber', p_request->'deliveryAddress'->>'street', p_request->'deliveryAddress'->>'subdivision', p_request->'deliveryAddress'->>'barangay', p_request->'deliveryAddress'->>'city', p_request->'deliveryAddress'->>'province', p_request->'deliveryAddress'->>'region', p_request->'deliveryAddress'->>'postalCode');
    insert into public.delivery (order_id, address, recipient_name, recipient_contact, delivery_fee, delivery_status)
    values (v_order_id, v_address, p_request->'deliveryAddress'->>'recipientName', p_request->'deliveryAddress'->>'recipientContact', v_delivery_fee, 'Pending');
  end if;
  return jsonb_build_object('orderId', v_order_id, 'orderNo', v_order_no, 'orderStatus', 'Pending', 'paymentStatus', v_payment_status, 'subtotal', v_subtotal, 'deliveryFee', v_delivery_fee, 'total', v_subtotal + v_delivery_fee, 'deliveryFeeConfirmed', false, 'duplicate', false);
exception when unique_violation then
  select * into v_existing from public.orders
  where customer_id = v_customer_id and client_submission_id = v_submission_id;
  if found then
    if v_existing.client_submission_hash is distinct from v_request_hash then raise exception 'This submission key is already associated with a different order request.' using errcode = '23505'; end if;
    select p.payment_status, p.proof_path into v_existing_payment_status, v_existing_payment_proof_path from public.payment p where p.order_id = v_existing.order_id order by p.created_at desc nulls last, p.payment_id desc limit 1;
    return jsonb_build_object('orderId', v_existing.order_id, 'orderNo', v_existing.order_no, 'orderStatus', v_existing.order_status, 'paymentStatus', v_existing_payment_status, 'subtotal', v_existing.subtotal, 'deliveryFee', v_existing.delivery_fee, 'total', v_existing.total_amount, 'deliveryFeeConfirmed', v_existing.delivery_fee_confirmed, 'paymentProofPath', v_existing_payment_proof_path, 'duplicate', true);
  end if;
  raise;
end;
$$;

revoke all on function public.submit_customer_order(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_customer_order(uuid, jsonb) to service_role;

create or replace function public.submit_customer_gcash_payment(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_request jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_order public.orders%rowtype;
  v_existing_payment public.payment%rowtype;
  v_placeholder public.payment%rowtype;
  v_submission_id uuid;
  v_request_hash text;
  v_reference_no text;
  v_proof_path text;
  v_placeholder_count integer;
  v_updated_rows integer;
begin
  if p_auth_user_id is null or p_order_id is null then
    raise exception 'Authentication and order are required.' using errcode = '42501';
  end if;
  if coalesce(p_request->>'idempotencyKey', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'A valid payment-attempt key is required.' using errcode = '22023';
  end if;
  if coalesce(p_request->>'referenceNumber', '') !~ '^[A-Za-z0-9-]{6,40}$' then
    raise exception 'Invalid GCash reference number.' using errcode = '22023';
  end if;

  v_reference_no := p_request->>'referenceNumber';
  v_proof_path := p_request->>'paymentProofPath';
  if v_proof_path is null
     or position(p_auth_user_id::text || '/' in v_proof_path) <> 1
     or position('..' in v_proof_path) > 0 then
    raise exception 'Invalid payment-proof path.' using errcode = '42501';
  end if;
  v_submission_id := (p_request->>'idempotencyKey')::uuid;
  v_request_hash := md5(jsonb_build_object(
    'orderId', p_order_id,
    'paymentMethod', 'GCash',
    'referenceNumber', v_reference_no,
    'paymentProofPath', v_proof_path
  )::text);

  select c.customer_id into v_customer_id
    from public.customer c
   where c.auth_user_id = p_auth_user_id;
  if v_customer_id is null then
    raise exception 'Customer profile could not be verified.' using errcode = '42501';
  end if;

  select o.* into v_order
    from public.orders o
   where o.order_id = p_order_id
     and o.customer_id = v_customer_id
   for update;
  if not found then
    raise exception 'The order could not be found.' using errcode = 'P0002';
  end if;

  select p.* into v_existing_payment
    from public.payment p
   where p.order_id = p_order_id
     and p.client_submission_id = v_submission_id;
  if found then
    if v_existing_payment.client_submission_hash is distinct from v_request_hash then
      raise exception 'This payment-attempt key is already associated with a different payment request.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'orderId', v_order.order_id,
      'orderNo', v_order.order_no,
      'orderStatus', v_order.order_status,
      'paymentId', v_existing_payment.payment_id,
      'paymentStatus', v_existing_payment.payment_status,
      'paymentReference', v_existing_payment.reference_no,
      'paymentProofPath', v_existing_payment.proof_path,
      'subtotal', v_order.subtotal,
      'deliveryFee', v_order.delivery_fee,
      'total', v_order.total_amount,
      'duplicate', true
    );
  end if;

  if v_order.order_type <> 'Delivery' then
    raise exception 'This payment action is only available for Delivery orders.' using errcode = '55000';
  end if;
  if v_order.order_status in ('Completed', 'Cancelled', 'Cancellation Requested') then
    raise exception 'This order cannot accept another payment attempt.' using errcode = '55000';
  end if;
  if v_order.order_type = 'Delivery' and v_order.delivery_fee_confirmed is not true then
    raise exception 'The delivery fee must be confirmed before submitting GCash payment.' using errcode = '55000';
  end if;

  if not exists (
    select 1
      from storage.objects so
     where so.bucket_id = 'payment-proofs'
       and so.name = v_proof_path
       and so.owner_id = p_auth_user_id::text
  ) then
    raise exception 'The payment proof could not be verified.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.payment p
     where p.order_id = p_order_id
       and p.payment_status = 'Paid'
  ) then
    raise exception 'This order has already been paid.' using errcode = '55000';
  end if;

  select count(*) into v_placeholder_count
    from public.payment p
   where p.order_id = p_order_id
     and p.payment_status = 'Unpaid'
     and p.reference_no is null
     and p.proof_path is null
     and p.client_submission_id is null;
  if v_placeholder_count <> 1 then
    raise exception 'The initial payment placeholder is not eligible for GCash submission.' using errcode = '55000';
  end if;

  select p.* into v_placeholder
    from public.payment p
   where p.order_id = p_order_id
     and p.payment_status = 'Unpaid'
     and p.reference_no is null
     and p.proof_path is null
     and p.client_submission_id is null
   order by p.created_at asc nulls last, p.payment_id asc
   limit 1
   for update;

  update public.payment
     set payment_method = 'GCash',
         amount = v_order.total_amount,
         payment_status = 'Pending Verification',
         reference_no = v_reference_no,
         proof_path = v_proof_path,
         client_submission_id = v_submission_id,
         client_submission_hash = v_request_hash
   where payment_id = v_placeholder.payment_id
     and payment_status = 'Unpaid'
     and reference_no is null
     and proof_path is null
     and client_submission_id is null;

  get diagnostics v_updated_rows = row_count;
  if v_updated_rows <> 1 then
    raise exception 'The initial payment placeholder could not be updated.' using errcode = '55000';
  end if;

  return jsonb_build_object(
    'orderId', v_order.order_id,
    'orderNo', v_order.order_no,
    'orderStatus', v_order.order_status,
    'paymentId', v_placeholder.payment_id,
    'paymentStatus', 'Pending Verification',
    'paymentReference', v_reference_no,
    'paymentProofPath', v_proof_path,
    'subtotal', v_order.subtotal,
    'deliveryFee', v_order.delivery_fee,
    'total', v_order.total_amount,
    'duplicate', false
  );
end;
$$;

revoke all on function public.submit_customer_gcash_payment(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_customer_gcash_payment(uuid, uuid, jsonb) to service_role;

create or replace function public.retry_customer_gcash_payment(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_request jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_order public.orders%rowtype;
  v_existing_payment public.payment%rowtype;
  v_latest_payment public.payment%rowtype;
  v_submission_id uuid;
  v_request_hash text;
  v_reference_no text;
  v_proof_path text;
  v_payment_id uuid;
begin
  if p_auth_user_id is null or p_order_id is null then
    raise exception 'Authentication and order are required.' using errcode = '42501';
  end if;
  if coalesce(p_request->>'idempotencyKey', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'A valid payment-attempt key is required.' using errcode = '22023';
  end if;
  if coalesce(p_request->>'referenceNumber', '') !~ '^[A-Za-z0-9-]{6,40}$' then
    raise exception 'Invalid GCash reference number.' using errcode = '22023';
  end if;
  v_reference_no := p_request->>'referenceNumber';
  v_proof_path := p_request->>'paymentProofPath';
  if v_proof_path is null or position(p_auth_user_id::text || '/' in v_proof_path) <> 1 or position('..' in v_proof_path) > 0 then
    raise exception 'Invalid payment-proof path.' using errcode = '42501';
  end if;
  v_submission_id := (p_request->>'idempotencyKey')::uuid;
  v_request_hash := md5(jsonb_build_object(
    'orderId', p_order_id,
    'paymentMethod', 'GCash',
    'referenceNumber', v_reference_no,
    'paymentProofPath', v_proof_path
  )::text);

  select c.customer_id into v_customer_id
    from public.customer c
   where c.auth_user_id = p_auth_user_id;
  if v_customer_id is null then
    raise exception 'Customer profile could not be verified.' using errcode = '42501';
  end if;

  select o.* into v_order
    from public.orders o
   where o.order_id = p_order_id
     and o.customer_id = v_customer_id
   for update;
  if not found then
    raise exception 'The order could not be found.' using errcode = 'P0002';
  end if;

  select p.* into v_existing_payment
    from public.payment p
   where p.order_id = p_order_id
     and p.client_submission_id = v_submission_id;
  if found then
    if v_existing_payment.client_submission_hash is distinct from v_request_hash then
      raise exception 'This payment-attempt key is already associated with a different payment request.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'orderId', v_order.order_id,
      'orderNo', v_order.order_no,
      'orderStatus', v_order.order_status,
      'paymentId', v_existing_payment.payment_id,
      'paymentStatus', v_existing_payment.payment_status,
      'paymentReference', v_existing_payment.reference_no,
      'paymentProofPath', v_existing_payment.proof_path,
      'subtotal', v_order.subtotal,
      'deliveryFee', v_order.delivery_fee,
      'total', v_order.total_amount,
      'duplicate', true
    );
  end if;

  if v_order.order_status in ('Completed', 'Cancelled', 'Cancellation Requested') then
    raise exception 'This order cannot accept another payment attempt.' using errcode = '55000';
  end if;
  if v_order.order_type = 'Delivery' and v_order.delivery_fee_confirmed is not true then
    raise exception 'The delivery fee must be confirmed before retrying GCash payment.' using errcode = '55000';
  end if;

  if not exists (
    select 1
      from storage.objects so
     where so.bucket_id = 'payment-proofs'
       and so.name = v_proof_path
       and so.owner_id = p_auth_user_id::text
  ) then
    raise exception 'The payment proof could not be verified.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.payment p
     where p.order_id = p_order_id
       and p.payment_status = 'Paid'
  ) then
    raise exception 'This order has already been paid.' using errcode = '55000';
  end if;
  if exists (
    select 1 from public.payment p
     where p.order_id = p_order_id
       and p.payment_status in ('Unpaid', 'Pending Verification')
  ) then
    raise exception 'An active payment attempt already exists.' using errcode = '55000';
  end if;

  select p.* into v_latest_payment
    from public.payment p
   where p.order_id = p_order_id
   order by p.created_at desc nulls last, p.payment_id desc
   limit 1;
  if not found or v_latest_payment.payment_method <> 'GCash' or v_latest_payment.payment_status <> 'Rejected' then
    raise exception 'A rejected GCash payment attempt is required before retrying.' using errcode = '55000';
  end if;

  insert into public.payment (
    order_id,
    payment_method,
    amount,
    payment_status,
    reference_no,
    proof_path,
    client_submission_id,
    client_submission_hash
  )
  values (
    p_order_id,
    'GCash',
    v_order.total_amount,
    'Pending Verification',
    v_reference_no,
    v_proof_path,
    v_submission_id,
    v_request_hash
  )
  returning payment_id into v_payment_id;

  return jsonb_build_object(
    'orderId', v_order.order_id,
    'orderNo', v_order.order_no,
    'orderStatus', v_order.order_status,
    'paymentId', v_payment_id,
    'paymentStatus', 'Pending Verification',
    'paymentReference', v_reference_no,
    'paymentProofPath', v_proof_path,
    'subtotal', v_order.subtotal,
    'deliveryFee', v_order.delivery_fee,
    'total', v_order.total_amount,
    'duplicate', false
  );
end;
$$;

revoke all on function public.retry_customer_gcash_payment(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.retry_customer_gcash_payment(uuid, uuid, jsonb) to service_role;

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
  v_payment_status text;
  v_payment_id uuid;
  v_has_paid_payment boolean;
  v_total numeric;
  v_placeholder_count integer;
begin
  if p_auth_user_id is null then raise exception 'Authentication is required.' using errcode = '42501'; end if;
  if p_order_id is null or p_delivery_fee is null or p_delivery_fee < 0 then raise exception 'A valid nonnegative delivery fee is required.' using errcode = '22023'; end if;
  if not exists (
    select 1
    from public.employee e
    join public.role r on r.role_id = e.role_id
    where e.auth_user_id = p_auth_user_id
      and lower(e.status) = 'active'
      and r.role_name in ('Owner', 'Staff')
  ) then raise exception 'You are not authorized to update delivery fees.' using errcode = '42501'; end if;

  select o.subtotal, o.order_type, o.order_status
    into v_subtotal, v_order_type, v_order_status
    from public.orders o
   where o.order_id = p_order_id
   for update of o;
  if not found then raise exception 'The order could not be found.' using errcode = 'P0002'; end if;
  if v_order_type <> 'Delivery' then raise exception 'Delivery fees apply only to Delivery orders.' using errcode = '22023'; end if;
  if v_order_status in ('Completed', 'Cancelled') then raise exception 'The delivery fee cannot be changed for a closed order.' using errcode = '55000'; end if;
  if exists (
    select 1 from public.orders o
     where o.order_id = p_order_id
       and o.delivery_fee_confirmed is true
  ) then
    raise exception 'The delivery fee has already been confirmed.' using errcode = '55000';
  end if;
  select exists (
    select 1
      from public.payment p
     where p.order_id = p_order_id
       and p.payment_status = 'Paid'
  ) into v_has_paid_payment;
  if v_has_paid_payment then raise exception 'The delivery fee cannot be changed after payment is marked Paid.' using errcode = '55000'; end if;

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

  select p.payment_id, p.payment_status
    into v_payment_id, v_payment_status
    from public.payment p
   where p.order_id = p_order_id
     and p.payment_status = 'Unpaid'
     and p.reference_no is null
     and p.proof_path is null
     and p.client_submission_id is null
   order by p.created_at desc nulls last, p.payment_id desc
   limit 1;

  v_total := coalesce(v_subtotal, 0) + p_delivery_fee;
  update public.orders
     set delivery_fee = p_delivery_fee,
         total_amount = v_total,
         delivery_fee_confirmed = true
   where order_id = p_order_id;
  update public.delivery
     set delivery_fee = p_delivery_fee
   where order_id = p_order_id;
  if v_payment_id is not null then
    update public.payment
       set amount = v_total
     where payment_id = v_payment_id
       and payment_status <> 'Paid';
  end if;
  return jsonb_build_object('orderId', p_order_id, 'deliveryFee', p_delivery_fee, 'total', v_total, 'deliveryFeeConfirmed', true);
end;
$$;

revoke all on function public.set_order_delivery_fee(uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.set_order_delivery_fee(uuid, uuid, numeric) to service_role;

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

  select o.order_status, o.order_type, o.delivery_fee_confirmed
    into v_current_status, v_order_type, v_delivery_fee_confirmed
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

  update public.orders
     set order_status = p_order_status
   where order_id = p_order_id;

  return jsonb_build_object('orderId', p_order_id, 'orderStatus', p_order_status);
end;
$$;

revoke all on function public.set_order_status(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_order_status(uuid, uuid, text) to service_role;

create or replace function public.request_order_cancellation(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_status text;
  v_cancellation_status text;
begin
  if p_auth_user_id is null or p_order_id is null then
    raise exception 'Authentication and order are required.' using errcode = '42501';
  end if;
  select c.customer_id into v_customer_id
    from public.customer c
   where c.auth_user_id = p_auth_user_id;
  if v_customer_id is null then
    raise exception 'Customer profile could not be verified.' using errcode = '42501';
  end if;

  select o.order_status, o.cancellation_status
    into v_status, v_cancellation_status
    from public.orders o
   where o.order_id = p_order_id
     and o.customer_id = v_customer_id
   for update;
  if not found then
    raise exception 'The order could not be found.' using errcode = 'P0002';
  end if;
  if v_status in ('Completed', 'Cancelled') then
    raise exception 'This order can no longer be cancelled.' using errcode = '55000';
  end if;
  if v_status = 'Cancellation Requested' or v_cancellation_status = 'Pending' then
    raise exception 'A cancellation request is already pending.' using errcode = '55000';
  end if;
  if v_status not in ('Pending', 'Pending Confirmation') then
    raise exception 'This order is not eligible for cancellation.' using errcode = '55000';
  end if;

  update public.orders
     set order_status = 'Cancellation Requested',
         cancellation_status = 'Pending',
         cancellation_requested_at = now(),
         cancellation_decided_at = null,
         cancellation_decided_by = null,
         cancellation_previous_status = v_status,
         cancellation_remarks = nullif(left(coalesce(p_remarks, ''), 500), '')
   where order_id = p_order_id;

  return jsonb_build_object(
    'orderId', p_order_id,
    'orderStatus', 'Cancellation Requested',
    'cancellationStatus', 'Pending'
  );
end;
$$;

revoke all on function public.request_order_cancellation(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.request_order_cancellation(uuid, uuid, text) to service_role;

create or replace function public.resolve_order_cancellation(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_decision text,
  p_remarks text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee_id uuid;
  v_status text;
  v_cancellation_status text;
  v_previous_status text;
  v_next_status text;
begin
  if p_auth_user_id is null or p_order_id is null or p_decision not in ('approve', 'reject') then
    raise exception 'A valid cancellation decision is required.' using errcode = '22023';
  end if;
  select e.employee_id into v_employee_id
    from public.employee e
    join public.role r on r.role_id = e.role_id
   where e.auth_user_id = p_auth_user_id
     and lower(e.status) = 'active'
     and r.role_name in ('Owner', 'Staff');
  if v_employee_id is null then
    raise exception 'You are not authorized to manage cancellations.' using errcode = '42501';
  end if;

  select o.order_status, o.cancellation_status, o.cancellation_previous_status
    into v_status, v_cancellation_status, v_previous_status
    from public.orders o
   where o.order_id = p_order_id
   for update;
  if not found then
    raise exception 'The order could not be found.' using errcode = 'P0002';
  end if;
  if v_status <> 'Cancellation Requested' or v_cancellation_status <> 'Pending' then
    raise exception 'This cancellation request is no longer pending.' using errcode = '55000';
  end if;

  v_next_status := case when p_decision = 'approve' then 'Cancelled' else coalesce(v_previous_status, 'Pending') end;
  update public.orders
     set order_status = v_next_status,
         cancellation_status = case when p_decision = 'approve' then 'Approved' else 'Rejected' end,
         cancellation_decided_at = now(),
         cancellation_decided_by = v_employee_id,
         cancellation_remarks = nullif(left(coalesce(p_remarks, cancellation_remarks, ''), 500), '')
   where order_id = p_order_id;

  return jsonb_build_object(
    'orderId', p_order_id,
    'orderStatus', v_next_status,
    'cancellationStatus', case when p_decision = 'approve' then 'Approved' else 'Rejected' end
  );
end;
$$;

revoke all on function public.resolve_order_cancellation(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.resolve_order_cancellation(uuid, uuid, text, text) to service_role;

create or replace function public.list_customer_orders(p_auth_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_orders jsonb;
begin
  select c.customer_id into v_customer_id
    from public.customer c
   where c.auth_user_id = p_auth_user_id;
  if v_customer_id is null then raise exception 'Customer profile could not be verified.' using errcode = '42501'; end if;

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
      where o.customer_id = v_customer_id
    ) rows;
  return v_orders;
end;
$$;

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

revoke all on function public.list_customer_orders(uuid) from public, anon, authenticated;
revoke all on function public.list_employee_orders(uuid) from public, anon, authenticated;
grant execute on function public.list_customer_orders(uuid) to service_role;
grant execute on function public.list_employee_orders(uuid) to service_role;
