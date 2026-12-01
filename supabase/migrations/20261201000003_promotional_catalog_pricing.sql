-- Promotional pricing is stored on the existing variant rows.  A product is
-- in the derived Promos category when at least one available variant has a
-- non-null promo_price; the menu_item row is never duplicated.
alter table public.item_variant
  add column if not exists promo_price numeric;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.item_variant'::regclass
      and conname = 'item_variant_promo_price_check'
  ) then
    alter table public.item_variant
      add constraint item_variant_promo_price_check
      check (promo_price is null or (promo_price > 0 and promo_price < price));
  end if;
end;
$$;

create or replace function public.set_menu_item_promotions(
  p_item_id uuid,
  p_variants jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_variant jsonb;
  v_variant_id uuid;
  v_promo_price numeric;
  v_item_id uuid;
begin
  if not public.is_owner() then
    raise exception 'Only active Owners may manage promotional prices.' using errcode = '42501';
  end if;
  if p_item_id is null or not exists (
    select 1 from public.menu_item where item_id = p_item_id
  ) then
    raise exception 'Menu item does not exist.' using errcode = 'P0002';
  end if;
  if pg_catalog.jsonb_typeof(p_variants) is distinct from 'array' then
    raise exception 'Promotional variants must be a JSON array.' using errcode = '22023';
  end if;

  -- Preflight every row before changing any variant.
  for v_variant in select value from pg_catalog.jsonb_array_elements(p_variants) loop
    if pg_catalog.jsonb_typeof(v_variant) <> 'object'
       or not (v_variant ? 'variantName')
       or pg_catalog.btrim(v_variant->>'variantName') = ''
       or pg_catalog.jsonb_typeof(v_variant->'variantName') <> 'string'
       or ((v_variant ? 'variantId') and v_variant->>'variantId' is not null and v_variant->>'variantId' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
       or (v_variant ? 'promoPrice' and pg_catalog.jsonb_typeof(v_variant->'promoPrice') not in ('number', 'null')) then
      raise exception 'Invalid promotional variant payload.' using errcode = '22023';
    end if;
    if v_variant->>'variantId' is null then
      select variant_id into v_variant_id
      from public.item_variant
      where item_id = p_item_id and variant_name = pg_catalog.btrim(v_variant->>'variantName');
    else
      v_variant_id := (v_variant->>'variantId')::uuid;
    end if;
    v_promo_price := nullif(v_variant->>'promoPrice', '')::numeric;
    select item_id into v_item_id from public.item_variant where variant_id = v_variant_id;
    if v_item_id is null or v_item_id <> p_item_id then
      raise exception 'Promotional variant does not belong to this menu item.' using errcode = '42501';
    end if;
    if v_promo_price is not null and not exists (
      select 1 from public.item_variant
      where variant_id = v_variant_id and v_promo_price > 0 and v_promo_price < price
    ) then
      raise exception 'Promotional price must be greater than zero and lower than the regular price.' using errcode = '22023';
    end if;
  end loop;

  for v_variant in select value from pg_catalog.jsonb_array_elements(p_variants) loop
    if v_variant->>'variantId' is null then
      select variant_id into v_variant_id
      from public.item_variant
      where item_id = p_item_id and variant_name = pg_catalog.btrim(v_variant->>'variantName');
    else
      v_variant_id := (v_variant->>'variantId')::uuid;
    end if;
    update public.item_variant
       set promo_price = nullif(v_variant->>'promoPrice', '')::numeric
     where variant_id = v_variant_id and item_id = p_item_id;
  end loop;
  return p_item_id;
end;
$$;

revoke all on function public.set_menu_item_promotions(uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.set_menu_item_promotions(uuid, jsonb)
  to authenticated;

-- Keep customer order pricing authoritative in the database.  This is the
-- existing order function with the catalog lookup extended to use promo_price;
-- all idempotency, payment, delivery, option, and historical snapshot logic
-- remains unchanged.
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
  if jsonb_typeof(p_request->'items') is distinct from 'array' or jsonb_array_length(p_request->'items') = 0 then raise exception 'The order must contain at least one item.' using errcode = '22023'; end if;
  if v_order_type not in ('Dine-in', 'Pickup', 'Delivery') then raise exception 'Invalid order type.' using errcode = '22023'; end if;
  if v_payment_method not in ('Cash', 'GCash') then raise exception 'Invalid payment method.' using errcode = '22023'; end if;
  if v_payment_method = 'GCash' and v_order_type <> 'Delivery' and coalesce(p_request->>'referenceNumber', '') !~ '^[A-Za-z0-9-]{6,40}$' then raise exception 'Invalid GCash reference number.' using errcode = '22023'; end if;
  if p_request->>'orderSource' is not null and p_request->>'orderSource' <> 'Customer' then raise exception 'Invalid order source.' using errcode = '22023'; end if;
  if p_request->>'orderStatus' is not null or p_request->>'paymentStatus' is not null or p_request->>'employeeId' is not null then raise exception 'Customers cannot provide managed order fields.' using errcode = '42501'; end if;
  if v_order_type = 'Delivery' and jsonb_typeof(p_request->'deliveryAddress') <> 'object' then raise exception 'Delivery address is required.' using errcode = '22023'; end if;
  if v_order_type = 'Delivery' and (lower(trim(coalesce(p_request->'deliveryAddress'->>'province', ''))) <> 'camarines sur' or lower(trim(coalesce(p_request->'deliveryAddress'->>'city', ''))) <> 'sipocot') then raise exception 'Delivery is limited to Sipocot, Camarines Sur.' using errcode = '22023'; end if;
  if v_order_type = 'Delivery' and (coalesce(trim(p_request->'deliveryAddress'->>'recipientName'), '') = '' or coalesce(trim(p_request->'deliveryAddress'->>'recipientContact'), '') = '') then raise exception 'Delivery recipient details are required.' using errcode = '22023'; end if;
  if v_order_type = 'Delivery' and (coalesce(trim(p_request->>'referenceNumber'), '') <> '' or p_request->>'paymentProofPath' is not null) then raise exception 'Delivery GCash details can be submitted after the delivery fee is confirmed.' using errcode = '22023'; end if;
  if v_payment_method = 'GCash' and v_order_type <> 'Delivery' and not (p_request ? 'paymentProofPath') then raise exception 'GCash proof is required.' using errcode = '22023'; end if;
  if v_payment_method = 'GCash' and v_order_type <> 'Delivery' and (p_request->>'paymentProofPath' is null or position(p_auth_user_id::text || '/' in p_request->>'paymentProofPath') <> 1 or position('..' in p_request->>'paymentProofPath') > 0) then raise exception 'Invalid payment-proof path.' using errcode = '42501'; end if;
  if v_payment_method = 'GCash' and v_order_type <> 'Delivery' and not exists (select 1 from storage.objects so where so.bucket_id = 'payment-proofs' and so.name = p_request->>'paymentProofPath' and so.owner_id = p_auth_user_id::text) then raise exception 'The payment proof could not be verified.' using errcode = '42501'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('menuItemId', value->>'menuItemId', 'variantId', value->>'variantId', 'optionIds', coalesce((select jsonb_agg(option_id order by option_id) from jsonb_array_elements_text(coalesce(value->'optionIds', '[]'::jsonb)) as options(option_id)), '[]'::jsonb), 'quantity', value->>'quantity', 'notes', coalesce(value->>'notes', '')) order by ordinality), '[]'::jsonb)
    into v_normalized_items
    from jsonb_array_elements(p_request->'items') with ordinality as item(value, ordinality);
  v_request_hash := md5(jsonb_build_object('orderType', v_order_type, 'paymentMethod', v_payment_method, 'referenceNumber', case when v_payment_method = 'GCash' then coalesce(p_request->>'referenceNumber', '') else '' end, 'paymentProofPath', case when v_payment_method = 'GCash' then p_request->>'paymentProofPath' else '' end, 'items', v_normalized_items, 'deliveryAddress', case when v_order_type = 'Delivery' then jsonb_build_object('houseNumber', p_request->'deliveryAddress'->>'houseNumber', 'street', p_request->'deliveryAddress'->>'street', 'subdivision', p_request->'deliveryAddress'->>'subdivision', 'barangay', p_request->'deliveryAddress'->>'barangay', 'city', p_request->'deliveryAddress'->>'city', 'province', p_request->'deliveryAddress'->>'province', 'region', p_request->'deliveryAddress'->>'region', 'postalCode', p_request->'deliveryAddress'->>'postalCode', 'recipientName', p_request->'deliveryAddress'->>'recipientName', 'recipientContact', p_request->'deliveryAddress'->>'recipientContact') else null end)::text);
  select c.customer_id into v_customer_id from public.customer c where c.auth_user_id = p_auth_user_id;
  if v_customer_id is null then raise exception 'Customer profile could not be verified.' using errcode = '42501'; end if;
  v_submission_id := (p_request->>'idempotencyKey')::uuid;
  select * into v_existing from public.orders where customer_id = v_customer_id and client_submission_id = v_submission_id;
  if found then
    if v_existing.client_submission_hash is distinct from v_request_hash then raise exception 'This submission key is already associated with a different order request.' using errcode = '23505'; end if;
    select p.payment_status, p.proof_path into v_existing_payment_status, v_existing_payment_proof_path from public.payment p where p.order_id = v_existing.order_id order by p.created_at desc nulls last, p.payment_id desc limit 1;
    return jsonb_build_object('orderId', v_existing.order_id, 'orderNo', v_existing.order_no, 'orderStatus', v_existing.order_status, 'paymentStatus', v_existing_payment_status, 'subtotal', v_existing.subtotal, 'deliveryFee', v_existing.delivery_fee, 'total', v_existing.total_amount, 'deliveryFeeConfirmed', v_existing.delivery_fee_confirmed, 'paymentProofPath', v_existing_payment_proof_path, 'duplicate', true);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('motopots-order-no-' || v_order_day::text, 0));
  select coalesce(max((substring(o.order_no from 5))::bigint), 0) + 1 into v_item_quantity from public.orders o where o.order_day = v_order_day and left(o.order_no, 4) = to_char(v_order_day, 'MMDD') and substring(o.order_no from 5) ~ '^[0-9]+$';
  v_order_no := to_char(v_order_day, 'MMDD') || case when v_item_quantity < 100 then lpad(v_item_quantity::text, 2, '0') else v_item_quantity::text end;
  v_payment_status := case when v_payment_method = 'GCash' and v_order_type <> 'Delivery' then 'Pending Verification' else 'Unpaid' end;
  insert into public.orders (order_no, order_day, client_submission_id, client_submission_hash, customer_id, employee_id, order_type, order_source, order_status, subtotal, discount_amount, delivery_fee, total_amount, delivery_fee_confirmed) values (v_order_no, v_order_day, v_submission_id, v_request_hash, v_customer_id, null, v_order_type, 'Customer', 'Pending', 0, 0, v_delivery_fee, 0, false) returning order_id into v_order_id;

  for v_item in select value from jsonb_array_elements(p_request->'items') loop
    begin
      v_item_id := (v_item->>'menuItemId')::uuid;
      v_variant_id := (v_item->>'variantId')::uuid;
      v_item_quantity := (v_item->>'quantity')::integer;
    exception when invalid_text_representation then raise exception 'Invalid catalog ID or quantity.' using errcode = '22023'; end;
    if v_item_quantity is null or v_item_quantity < 1 or v_item_quantity > 99 then raise exception 'Invalid item quantity.' using errcode = '22023'; end if;
    select m.item_name into v_item_name from public.menu_item m where m.item_id = v_item_id and m.is_available;
    if v_item_name is null then raise exception 'A selected menu item is unavailable.' using errcode = '22023'; end if;
    select v.variant_name, coalesce(v.promo_price, v.price) into v_variant_name, v_variant_price from public.item_variant v where v.variant_id = v_variant_id and v.item_id = v_item_id and v.is_available;
    if v_variant_name is null then raise exception 'A selected variant is unavailable.' using errcode = '22023'; end if;
    v_item_notes := nullif(trim(coalesce(v_item->>'notes', '')), '');
    insert into public.order_item (order_id, item_id, variant_id, item_name_snapshot, variant_name_snapshot, quantity, unit_price, notes) values (v_order_id, v_item_id, v_variant_id, v_item_name, v_variant_name, v_item_quantity, v_variant_price, v_item_notes) returning order_item_id into v_order_item_id;
    v_item_options := coalesce(v_item->'optionIds', '[]'::jsonb);
    if jsonb_typeof(v_item_options) <> 'array' then raise exception 'Invalid option selection.' using errcode = '22023'; end if;
    if (select count(*) from jsonb_array_elements(v_item_options)) <> (select count(distinct value::text) from jsonb_array_elements(v_item_options)) then raise exception 'An option was selected more than once.' using errcode = '22023'; end if;
    v_option_total := 0;
    for v_option_id in select value::text::uuid from jsonb_array_elements_text(v_item_options) loop
      select io.option_name, io.extra_price, og.option_group_id, og.selection_type, og.is_required, og.min_selections, og.max_selections into v_option_name, v_extra_price, v_group_id, v_selection_type, v_required, v_min, v_max from public.item_option io join public.option_group og on og.option_group_id = io.option_group_id where io.option_id = v_option_id and io.is_available and og.item_id = v_item_id;
      if v_option_name is null then raise exception 'A selected option is unavailable or invalid.' using errcode = '22023'; end if;
      v_option_total := v_option_total + v_extra_price;
      insert into public.order_item_option (order_item_id, option_id, option_name_snapshot, extra_price_snapshot, quantity) values (v_order_item_id, v_option_id, v_option_name, v_extra_price, 1);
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
  insert into public.payment (order_id, payment_method, amount, payment_status, reference_no, proof_path) values (v_order_id, v_payment_method, v_subtotal, v_payment_status, case when v_order_type = 'Delivery' then null else nullif(p_request->>'referenceNumber', '') end, case when v_order_type = 'Delivery' then null else nullif(p_request->>'paymentProofPath', '') end);
  if v_order_type = 'Delivery' then
    v_address := concat_ws(', ', p_request->'deliveryAddress'->>'houseNumber', p_request->'deliveryAddress'->>'street', p_request->'deliveryAddress'->>'subdivision', p_request->'deliveryAddress'->>'barangay', p_request->'deliveryAddress'->>'city', p_request->'deliveryAddress'->>'province', p_request->'deliveryAddress'->>'region', p_request->'deliveryAddress'->>'postalCode');
    insert into public.delivery (order_id, address, recipient_name, recipient_contact, delivery_fee, delivery_status) values (v_order_id, v_address, p_request->'deliveryAddress'->>'recipientName', p_request->'deliveryAddress'->>'recipientContact', v_delivery_fee, 'Pending');
  end if;
  return jsonb_build_object('orderId', v_order_id, 'orderNo', v_order_no, 'orderStatus', 'Pending', 'paymentStatus', v_payment_status, 'subtotal', v_subtotal, 'deliveryFee', v_delivery_fee, 'total', v_subtotal + v_delivery_fee, 'deliveryFeeConfirmed', false, 'duplicate', false);
exception when unique_violation then
  select * into v_existing from public.orders where customer_id = v_customer_id and client_submission_id = v_submission_id;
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
