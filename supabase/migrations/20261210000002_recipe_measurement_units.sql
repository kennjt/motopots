-- Recipe measurement units and inventory-unit conversion support.
-- Existing recipe rows remain legacy-compatible because measurement_unit is
-- nullable and is interpreted as the inventory item's current unit.

create table if not exists public.measurement_unit (
  unit_code text primary key,
  display_name text not null,
  conversion_category text not null check (conversion_category in ('weight', 'volume', 'count', 'food_preparation', 'packaging')),
  base_unit text not null,
  to_base_factor numeric(30,12) not null check (to_base_factor > 0)
);

insert into public.measurement_unit (unit_code, display_name, conversion_category, base_unit, to_base_factor)
values
  ('kg', 'Kilogram (kg)', 'weight', 'g', 1000),
  ('g', 'Gram (g)', 'weight', 'g', 1),
  ('mg', 'Milligram (mg)', 'weight', 'g', 0.001),
  ('L', 'Liter (L)', 'volume', 'ml', 1000),
  ('ml', 'Milliliter (ml)', 'volume', 'ml', 1),
  ('gal', 'US gallon (gal)', 'volume', 'ml', 3785.411784),
  ('qt', 'US quart (qt)', 'volume', 'ml', 946.352946),
  ('pt', 'US pint (pt)', 'volume', 'ml', 473.176473),
  ('cup', 'Metric cup (cup)', 'volume', 'ml', 250),
  ('tbsp', 'Philippine tablespoon (tbsp)', 'volume', 'ml', 10),
  ('tsp', 'Teaspoon (tsp)', 'volume', 'ml', 5),
  ('pc', 'Piece (pc)', 'count', 'pc', 1),
  ('piece', 'Piece', 'count', 'pc', 1),
  ('whole', 'Whole', 'count', 'pc', 1),
  ('slice', 'Slice', 'count', 'slice', 1),
  ('portion', 'Portion', 'count', 'portion', 1),
  ('scoop', 'Scoop', 'count', 'scoop', 1),
  ('pinch', 'Pinch', 'food_preparation', 'pinch', 1),
  ('dash', 'Dash', 'food_preparation', 'dash', 1),
  ('drop', 'Drop', 'food_preparation', 'drop', 1),
  ('pump', 'Pump', 'food_preparation', 'pump', 1),
  ('clove', 'Clove', 'food_preparation', 'clove', 1),
  ('stalk', 'Stalk', 'food_preparation', 'stalk', 1),
  ('bunch', 'Bunch', 'food_preparation', 'bunch', 1),
  ('sheet', 'Sheet', 'food_preparation', 'sheet', 1),
  ('stick', 'Stick', 'food_preparation', 'stick', 1),
  ('sachet', 'Sachet', 'packaging', 'sachet', 1),
  ('bottle', 'Bottle', 'packaging', 'bottle', 1),
  ('can', 'Can', 'packaging', 'can', 1),
  ('pouch', 'Pouch', 'packaging', 'pouch', 1),
  ('pack', 'Pack', 'packaging', 'pack', 1),
  ('box', 'Box', 'packaging', 'box', 1),
  ('tray', 'Tray', 'packaging', 'tray', 1)
on conflict (unit_code) do nothing;

alter table public.recipe
  add column if not exists measurement_unit text references public.measurement_unit(unit_code);

alter table public.inventory_item
  alter column qty_on_hand type numeric(18,9),
  alter column reorder_level type numeric(18,9);

alter table public.recipe
  alter column qty_used type numeric(18,9);

alter table public.stock_movement
  alter column quantity type numeric(18,9),
  add column if not exists quantity_unit text;

alter table public.inventory_order_reservation
  add column if not exists quantity_unit text;

create table if not exists public.inventory_unit_conversion (
  inventory_id uuid not null references public.inventory_item(inventory_id) on delete cascade,
  unit_code text not null check (btrim(unit_code) <> ''),
  base_unit text not null references public.measurement_unit(unit_code),
  to_base_factor numeric(30,12) not null check (to_base_factor > 0),
  primary key (inventory_id, unit_code)
);

create index if not exists inventory_unit_conversion_unit_idx
  on public.inventory_unit_conversion(unit_code);

alter table public.measurement_unit enable row level security;
alter table public.inventory_unit_conversion enable row level security;

drop policy if exists "Authenticated users can view measurement units" on public.measurement_unit;
create policy "Authenticated users can view measurement units"
  on public.measurement_unit for select to authenticated using (true);

drop policy if exists "Employees can view ingredient conversions" on public.inventory_unit_conversion;
create policy "Employees can view ingredient conversions"
  on public.inventory_unit_conversion for select to authenticated
  using (public.is_owner() or public.is_staff());

drop policy if exists "Owners can manage ingredient conversions" on public.inventory_unit_conversion;
create policy "Owners can manage ingredient conversions"
  on public.inventory_unit_conversion for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

grant select on public.measurement_unit to authenticated;
grant select on public.inventory_unit_conversion to authenticated;
grant insert, update, delete on public.inventory_unit_conversion to authenticated;

create or replace function public.convert_recipe_quantity_to_stock_unit(
  p_inventory_id uuid,
  p_recipe_unit text,
  p_quantity numeric
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stock_unit text;
  v_recipe_base text;
  v_stock_base text;
  v_recipe_category text;
  v_stock_category text;
  v_recipe_factor numeric;
  v_stock_factor numeric;
  v_recipe_explicit boolean;
  v_stock_explicit boolean;
  v_automatic boolean;
begin
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Recipe quantity must be greater than zero.' using errcode = '22023';
  end if;
  select i.unit into v_stock_unit
    from public.inventory_item i
   where i.inventory_id = p_inventory_id;
  if not found then
    raise exception 'The recipe references an unknown inventory item.' using errcode = '22023';
  end if;
  if p_recipe_unit is null or btrim(p_recipe_unit) = '' then
    p_recipe_unit := v_stock_unit;
  end if;
  if p_recipe_unit = v_stock_unit then
    return p_quantity;
  end if;

  select d.base_unit, d.conversion_category, d.to_base_factor, d.explicit
    into v_recipe_base, v_recipe_category, v_recipe_factor, v_recipe_explicit
    from (
      select m.base_unit, m.conversion_category, m.to_base_factor, false as explicit
        from public.measurement_unit m
       where m.unit_code = p_recipe_unit
      union all
       select m.base_unit, m.conversion_category, c.to_base_factor * m.to_base_factor, true as explicit
        from public.inventory_unit_conversion c
        join public.measurement_unit m on m.unit_code = c.base_unit
       where c.inventory_id = p_inventory_id and c.unit_code = p_recipe_unit
    ) d
   order by d.explicit desc
   limit 1;
  if v_recipe_base is null then
    raise exception 'No conversion is configured for recipe unit %.', p_recipe_unit using errcode = '22023';
  end if;

  select d.base_unit, d.conversion_category, d.to_base_factor, d.explicit
    into v_stock_base, v_stock_category, v_stock_factor, v_stock_explicit
    from (
      select m.base_unit, m.conversion_category, m.to_base_factor, false as explicit
        from public.measurement_unit m
       where m.unit_code = v_stock_unit
      union all
       select m.base_unit, m.conversion_category, c.to_base_factor * m.to_base_factor, true as explicit
        from public.inventory_unit_conversion c
        join public.measurement_unit m on m.unit_code = c.base_unit
       where c.inventory_id = p_inventory_id and c.unit_code = v_stock_unit
    ) d
   order by d.explicit desc
   limit 1;
  if v_stock_base is null then
    raise exception 'No conversion is configured for inventory unit %.', v_stock_unit using errcode = '22023';
  end if;
  if v_recipe_base <> v_stock_base then
    raise exception 'Units % and % are incompatible for this ingredient.', p_recipe_unit, v_stock_unit using errcode = '22023';
  end if;
  v_automatic := (v_recipe_category in ('weight', 'volume') and v_stock_category = v_recipe_category)
    or (v_recipe_category = 'count' and v_stock_category = 'count' and v_recipe_base = 'pc');
  if not v_automatic and not (v_recipe_explicit or v_stock_explicit) then
    raise exception 'An ingredient-specific conversion is required for % and %.', p_recipe_unit, v_stock_unit using errcode = '22023';
  end if;
  return p_quantity * v_recipe_factor / v_stock_factor;
end;
$$;

revoke all on function public.convert_recipe_quantity_to_stock_unit(uuid, text, numeric) from public, anon, authenticated;

create or replace function public.get_menu_inventory_availability(p_item_ids uuid[])
returns table (item_id uuid, inventory_id uuid, required_quantity numeric, available_quantity numeric)
language sql
security definer
set search_path = ''
as $$
  with requirements as (
    select r.item_id,
           r.inventory_id,
           sum(public.convert_recipe_quantity_to_stock_unit(r.inventory_id, coalesce(r.measurement_unit, i.unit), r.qty_used))::numeric as required_quantity
      from public.recipe r
      left join public.inventory_item i on i.inventory_id = r.inventory_id
     group by r.item_id, r.inventory_id
  )
  select requirements.item_id,
         requirements.inventory_id,
         requirements.required_quantity,
         greatest(
           coalesce(i.qty_on_hand, 0)
           - coalesce(sum(case
               when res.status = 'reserved' and o.order_status in ('Pending', 'Pending Confirmation')
               then public.convert_recipe_quantity_to_stock_unit(i.inventory_id, coalesce(res.quantity_unit, i.unit), res.reserved_quantity)
               else 0
             end), 0),
           0
         ) as available_quantity
    from requirements
    join public.inventory_item i on i.inventory_id = requirements.inventory_id
    left join public.inventory_order_reservation res on res.inventory_id = requirements.inventory_id
    left join public.orders o on o.order_id = res.order_id
   where p_item_ids is null or requirements.item_id = any(p_item_ids)
   group by requirements.item_id, requirements.inventory_id, requirements.required_quantity, i.qty_on_hand
   order by requirements.item_id, requirements.inventory_id;
$$;

revoke all on function public.get_menu_inventory_availability(uuid[]) from public;
grant execute on function public.get_menu_inventory_availability(uuid[]) to anon, authenticated;

create or replace function public.reserve_customer_order_inventory(
  p_auth_user_id uuid,
  p_request jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_submission_id uuid;
  v_item jsonb;
  v_item_id uuid;
  v_quantity integer;
  v_requirement record;
  v_item_row public.inventory_item%rowtype;
  v_reserved numeric;
begin
  if p_auth_user_id is null then raise exception 'Authentication is required.' using errcode = '42501'; end if;
  v_submission_id := (p_request->>'idempotencyKey')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('motopots-submission-' || v_submission_id::text, 0));
  if exists (select 1 from public.inventory_order_reservation where submission_id = v_submission_id) then return; end if;

  for v_item in select value from jsonb_array_elements(p_request->'items') loop
    if coalesce(v_item->>'menuItemId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       or coalesce(v_item->>'quantity', '') !~ '^[0-9]+$' then
      raise exception 'Invalid catalog ID or quantity.' using errcode = '22023';
    end if;
    v_item_id := (v_item->>'menuItemId')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    if v_quantity < 1 or v_quantity > 99 then raise exception 'Invalid item quantity.' using errcode = '22023'; end if;
    if not exists (select 1 from public.recipe where item_id = v_item_id) then
      raise exception 'A recipe is required before this menu item can be ordered.' using errcode = '22023';
    end if;
  end loop;

  for v_requirement in
    select r.inventory_id, i.unit as quantity_unit,
           sum(public.convert_recipe_quantity_to_stock_unit(r.inventory_id, coalesce(r.measurement_unit, i.unit), r.qty_used) * (value->>'quantity')::numeric)::numeric as required_quantity
      from jsonb_array_elements(p_request->'items') item(value)
      join public.recipe r on r.item_id = (value->>'menuItemId')::uuid
      join public.inventory_item i on i.inventory_id = r.inventory_id
     group by r.inventory_id, i.unit
     order by r.inventory_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('motopots-inventory-' || v_requirement.inventory_id::text, 0));
    select * into v_item_row from public.inventory_item where inventory_id = v_requirement.inventory_id and is_active for update;
    if not found then raise exception 'A required inventory ingredient is unavailable.' using errcode = '22003'; end if;
    select coalesce(sum(public.convert_recipe_quantity_to_stock_unit(reservation_row.inventory_id, coalesce(reservation_row.quantity_unit, v_item_row.unit), reservation_row.reserved_quantity)), 0) into v_reserved
      from public.inventory_order_reservation reservation_row
     where reservation_row.inventory_id = v_requirement.inventory_id
       and reservation_row.status = 'reserved'
       and exists (select 1 from public.orders reserved_order where reserved_order.order_id = reservation_row.order_id and reserved_order.order_status in ('Pending', 'Pending Confirmation'));
    if v_item_row.qty_on_hand - v_reserved < v_requirement.required_quantity then raise exception 'Insufficient ingredient stock.' using errcode = '22003'; end if;
    insert into public.inventory_order_reservation (submission_id, inventory_id, reserved_quantity, quantity_unit)
    values (v_submission_id, v_requirement.inventory_id, v_requirement.required_quantity, v_requirement.quantity_unit);
  end loop;
end;
$$;

revoke all on function public.reserve_customer_order_inventory(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.reserve_customer_order_inventory(uuid, jsonb) to service_role;

create or replace function public.adjust_inventory_stock(
  p_inventory_id uuid,
  p_quantity_delta numeric,
  p_movement_type text,
  p_reason text default null,
  p_unit_cost numeric default null,
  p_supplier_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee_id uuid;
  v_item public.inventory_item%rowtype;
  v_quantity numeric;
begin
  if auth.uid() is null then raise exception 'Authentication is required.' using errcode = '42501'; end if;
  select e.employee_id into v_employee_id from public.employee e join public.role r on r.role_id = e.role_id where e.auth_user_id = auth.uid() and lower(e.status) = 'active' and lower(r.role_name) = 'owner';
  if v_employee_id is null then raise exception 'Only active Owner accounts may adjust inventory.' using errcode = '42501'; end if;
  if p_inventory_id is null or p_quantity_delta is null or p_quantity_delta = 0 then raise exception 'A nonzero inventory adjustment is required.' using errcode = '22023'; end if;
  if p_movement_type is null or p_movement_type not in ('Stock In', 'Stock Out', 'Adjustment', 'Waste', 'Return', 'Purchase Receipt') then raise exception 'The inventory movement type is invalid.' using errcode = '22023'; end if;
  if p_movement_type in ('Stock In', 'Purchase Receipt', 'Return') and p_quantity_delta < 0 then raise exception '% movement quantity must be positive.', p_movement_type using errcode = '22023'; end if;
  if p_movement_type in ('Stock Out', 'Waste') and p_quantity_delta > 0 then raise exception '% movement quantity must be negative.', p_movement_type using errcode = '22023'; end if;
  if p_unit_cost is not null and p_unit_cost < 0 then raise exception 'Unit cost cannot be negative.' using errcode = '22023'; end if;
  select * into v_item from public.inventory_item where inventory_id = p_inventory_id and is_active for update;
  if not found then raise exception 'The inventory item could not be found.' using errcode = 'P0002'; end if;
  if v_item.qty_on_hand + p_quantity_delta < 0 then raise exception 'Insufficient % stock. Required adjustment: %, available: %.', v_item.item_name, abs(p_quantity_delta), v_item.qty_on_hand using errcode = '22003', detail = jsonb_build_object('itemName', v_item.item_name, 'available', v_item.qty_on_hand, 'requestedDelta', p_quantity_delta)::text; end if;
  v_quantity := abs(p_quantity_delta);
  update public.inventory_item set qty_on_hand = qty_on_hand + p_quantity_delta where inventory_id = p_inventory_id;
  insert into public.stock_movement (inventory_id, supplier_id, employee_id, movement_type, quantity, quantity_unit, unit_cost, reason)
  values (p_inventory_id, p_supplier_id, v_employee_id, p_movement_type, v_quantity, v_item.unit, p_unit_cost, p_reason);
  return jsonb_build_object('inventoryId', p_inventory_id, 'itemName', v_item.item_name, 'quantity', v_item.qty_on_hand + p_quantity_delta);
end;
$$;

revoke all on function public.adjust_inventory_stock(uuid, numeric, text, text, numeric, uuid) from public, anon;
grant execute on function public.adjust_inventory_stock(uuid, numeric, text, text, numeric, uuid) to authenticated;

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
  v_employee_id uuid;
  v_current_status text;
  v_order_type text;
  v_delivery_fee_confirmed boolean;
  v_completed_at timestamptz;
  v_requirement record;
  v_item public.inventory_item%rowtype;
  v_deducted numeric;
  v_reserved numeric;
begin
  if p_auth_user_id is null or p_order_id is null or p_order_status is null then raise exception 'A valid order status is required.' using errcode = '22023'; end if;
  if p_order_status not in ('Pending', 'Pending Confirmation', 'Preparing', 'Ready for Pickup', 'Completed', 'Cancelled') then raise exception 'That order status is not supported.' using errcode = '22023'; end if;
  select e.employee_id into v_employee_id from public.employee e join public.role r on r.role_id = e.role_id where e.auth_user_id = p_auth_user_id and lower(e.status) = 'active' and lower(r.role_name) in ('owner', 'staff');
  if v_employee_id is null then raise exception 'You are not authorized to update order status.' using errcode = '42501'; end if;
  select o.order_status, o.order_type, o.delivery_fee_confirmed, o.completed_at into v_current_status, v_order_type, v_delivery_fee_confirmed, v_completed_at from public.orders o where o.order_id = p_order_id for update;
  if not found then raise exception 'The order could not be found.' using errcode = 'P0002'; end if;
  if v_current_status = p_order_status then raise exception 'The order already has that status.' using errcode = '55000'; end if;
  if p_order_status = 'Preparing' and v_order_type = 'Delivery' and v_delivery_fee_confirmed is not true then raise exception 'Set and confirm the delivery fee before preparing this order.' using errcode = '55000'; end if;
  if not ((v_current_status = 'Pending' and p_order_status in ('Pending Confirmation', 'Cancelled')) or (v_current_status = 'Pending Confirmation' and p_order_status in ('Preparing', 'Cancelled')) or (v_current_status = 'Preparing' and p_order_status in ('Ready for Pickup', 'Completed', 'Cancelled')) or (v_current_status = 'Ready for Pickup' and p_order_status = 'Completed')) then raise exception 'That order status transition is not allowed.' using errcode = '55000'; end if;

  if v_current_status = 'Pending Confirmation' and p_order_status = 'Preparing' then
    for v_requirement in
      with recipe_requirements as (
        select r.inventory_id,
               i.unit as quantity_unit,
               sum(public.convert_recipe_quantity_to_stock_unit(r.inventory_id, coalesce(r.measurement_unit, i.unit), r.qty_used) * oi.quantity)::numeric as required_quantity
          from public.order_item oi
          join public.recipe r on r.item_id = oi.item_id
          join public.inventory_item i on i.inventory_id = r.inventory_id
         where oi.order_id = p_order_id
         group by r.inventory_id, i.unit
      ), reservation_requirements as (
        select res.inventory_id,
               i.unit as quantity_unit,
               sum(public.convert_recipe_quantity_to_stock_unit(res.inventory_id, coalesce(res.quantity_unit, i.unit), res.reserved_quantity))::numeric as reserved_quantity
          from public.inventory_order_reservation res
          join public.inventory_item i on i.inventory_id = res.inventory_id
         where res.order_id = p_order_id
           and res.status = 'reserved'
         group by res.inventory_id, i.unit
      )
      select inventory_id, quantity_unit, reserved_quantity as required_quantity
        from reservation_requirements
      union all
      select req.inventory_id, req.quantity_unit, req.required_quantity
        from recipe_requirements req
       where not exists (select 1 from public.inventory_order_reservation where order_id = p_order_id)
       order by inventory_id
    loop
      perform pg_advisory_xact_lock(hashtextextended('motopots-inventory-' || v_requirement.inventory_id::text, 0));
      select * into v_item from public.inventory_item where inventory_id = v_requirement.inventory_id and is_active for update;
      if not found then raise exception 'The recipe references an inactive inventory item.' using errcode = '55000'; end if;
      select coalesce(sum(public.convert_recipe_quantity_to_stock_unit(reservation_row.inventory_id, coalesce(reservation_row.quantity_unit, v_item.unit), reservation_row.reserved_quantity)), 0) into v_reserved from public.inventory_order_reservation reservation_row join public.orders reserved_order on reserved_order.order_id = reservation_row.order_id where reservation_row.inventory_id = v_requirement.inventory_id and reservation_row.order_id is distinct from p_order_id and reservation_row.status = 'reserved' and reserved_order.order_status in ('Pending', 'Pending Confirmation');
      if v_item.qty_on_hand - v_reserved < v_requirement.required_quantity then raise exception 'Insufficient % stock after pending customer reservations. Required: %, available: %.', v_item.item_name, v_requirement.required_quantity, v_item.qty_on_hand - v_reserved using errcode = '22003', detail = jsonb_build_object('itemName', v_item.item_name, 'required', v_requirement.required_quantity, 'available', v_item.qty_on_hand - v_reserved)::text; end if;
      select sm.quantity into v_deducted from public.stock_movement sm where sm.order_id = p_order_id and sm.inventory_id = v_requirement.inventory_id and sm.movement_type = 'Stock Out' for update;
      if found and v_deducted <> v_requirement.required_quantity then raise exception 'Existing Stock Out for % records quantity %, but the recorded order requirement is %.', v_item.item_name, v_deducted, v_requirement.required_quantity using errcode = '22023'; end if;
      if not found and v_item.qty_on_hand < v_requirement.required_quantity then raise exception 'Insufficient % stock. Required: %, available: %.', v_item.item_name, v_requirement.required_quantity, v_item.qty_on_hand using errcode = '22003', detail = jsonb_build_object('itemName', v_item.item_name, 'required', v_requirement.required_quantity, 'available', v_item.qty_on_hand)::text; end if;
    end loop;
    for v_requirement in
      with recipe_requirements as (
        select r.inventory_id,
               i.unit as quantity_unit,
               sum(public.convert_recipe_quantity_to_stock_unit(r.inventory_id, coalesce(r.measurement_unit, i.unit), r.qty_used) * oi.quantity)::numeric as required_quantity
          from public.order_item oi
          join public.recipe r on r.item_id = oi.item_id
          join public.inventory_item i on i.inventory_id = r.inventory_id
         where oi.order_id = p_order_id
         group by r.inventory_id, i.unit
      ), reservation_requirements as (
        select res.inventory_id,
               i.unit as quantity_unit,
               sum(public.convert_recipe_quantity_to_stock_unit(res.inventory_id, coalesce(res.quantity_unit, i.unit), res.reserved_quantity))::numeric as reserved_quantity
          from public.inventory_order_reservation res
          join public.inventory_item i on i.inventory_id = res.inventory_id
         where res.order_id = p_order_id
           and res.status = 'reserved'
         group by res.inventory_id, i.unit
      )
      select inventory_id, quantity_unit, reserved_quantity as required_quantity
        from reservation_requirements
      union all
      select req.inventory_id, req.quantity_unit, req.required_quantity
        from recipe_requirements req
       where not exists (select 1 from public.inventory_order_reservation where order_id = p_order_id)
       order by inventory_id
    loop
      select sm.quantity into v_deducted from public.stock_movement sm where sm.order_id = p_order_id and sm.inventory_id = v_requirement.inventory_id and sm.movement_type = 'Stock Out';
      if not found then
        update public.inventory_item set qty_on_hand = qty_on_hand - v_requirement.required_quantity where inventory_id = v_requirement.inventory_id;
        insert into public.stock_movement (inventory_id, employee_id, order_id, movement_type, quantity, quantity_unit, reason) values (v_requirement.inventory_id, v_employee_id, p_order_id, 'Stock Out', v_requirement.required_quantity, v_requirement.quantity_unit, 'Order entered Preparing');
      end if;
    end loop;
  elsif v_current_status = 'Preparing' and p_order_status = 'Cancelled' then
    for v_requirement in
      select sm.inventory_id, sum(sm.quantity)::numeric as restore_quantity, max(sm.quantity_unit) as quantity_unit
        from public.stock_movement sm where sm.order_id = p_order_id and sm.movement_type = 'Stock Out' and not exists (select 1 from public.stock_movement returned where returned.order_id = sm.order_id and returned.inventory_id = sm.inventory_id and returned.movement_type = 'Return') group by sm.inventory_id order by sm.inventory_id
    loop
      select * into v_item from public.inventory_item where inventory_id = v_requirement.inventory_id for update;
      if not found then raise exception 'The deducted inventory item no longer exists.' using errcode = '55000'; end if;
      update public.inventory_item set qty_on_hand = qty_on_hand + v_requirement.restore_quantity where inventory_id = v_requirement.inventory_id;
      insert into public.stock_movement (inventory_id, employee_id, order_id, movement_type, quantity, quantity_unit, reason) values (v_requirement.inventory_id, v_employee_id, p_order_id, 'Return', v_requirement.restore_quantity, coalesce(v_requirement.quantity_unit, v_item.unit), 'Cancelled order restoration');
    end loop;
  end if;
  if p_order_status = 'Completed' and v_completed_at is null then v_completed_at := now(); end if;
  update public.orders set order_status = p_order_status, completed_at = v_completed_at where order_id = p_order_id;
  return jsonb_build_object('orderId', p_order_id, 'orderStatus', p_order_status, 'completedAt', v_completed_at);
end;
$$;

revoke all on function public.set_order_status(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_order_status(uuid, uuid, text) to service_role;

