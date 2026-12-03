-- Inventory integration for the existing inventory_item, recipe, stock_movement,
-- and supplier tables. This migration is intentionally not applied here.

alter table public.stock_movement
  add column if not exists order_id uuid references public.orders(order_id) on delete set null;

create index if not exists stock_movement_order_id_idx
  on public.stock_movement(order_id)
  where order_id is not null;

create unique index if not exists stock_movement_order_stock_out_key
  on public.stock_movement(order_id, inventory_id)
  where order_id is not null and movement_type = 'Stock Out';

create unique index if not exists stock_movement_order_return_key
  on public.stock_movement(order_id, inventory_id)
  where order_id is not null and movement_type = 'Return';

revoke all on table public.inventory_item, public.recipe, public.stock_movement, public.supplier from anon;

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
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  select e.employee_id into v_employee_id
    from public.employee e
    join public.role r on r.role_id = e.role_id
   where e.auth_user_id = auth.uid()
     and lower(e.status) = 'active'
     and lower(r.role_name) = 'owner';
  if v_employee_id is null then
    raise exception 'Only active Owner accounts may adjust inventory.' using errcode = '42501';
  end if;
  if p_inventory_id is null or p_quantity_delta is null or p_quantity_delta = 0 then
    raise exception 'A nonzero inventory adjustment is required.' using errcode = '22023';
  end if;
  if p_movement_type is null
     or p_movement_type not in ('Stock In', 'Stock Out', 'Adjustment', 'Waste', 'Return', 'Purchase Receipt') then
    raise exception 'The inventory movement type is invalid.' using errcode = '22023';
  end if;
  if p_movement_type in ('Stock In', 'Purchase Receipt', 'Return') and p_quantity_delta < 0 then
    raise exception '% movement quantity must be positive.', p_movement_type using errcode = '22023';
  end if;
  if p_movement_type in ('Stock Out', 'Waste') and p_quantity_delta > 0 then
    raise exception '% movement quantity must be negative.', p_movement_type using errcode = '22023';
  end if;
  if p_unit_cost is not null and p_unit_cost < 0 then
    raise exception 'Unit cost cannot be negative.' using errcode = '22023';
  end if;
  select * into v_item
    from public.inventory_item
   where inventory_id = p_inventory_id
     and is_active
   for update;
  if not found then
    raise exception 'The inventory item could not be found.' using errcode = 'P0002';
  end if;
  if v_item.qty_on_hand + p_quantity_delta < 0 then
    raise exception 'Insufficient % stock. Required adjustment: %, available: %.',
            v_item.item_name, abs(p_quantity_delta), v_item.qty_on_hand
      using errcode = '22003',
            detail = jsonb_build_object('itemName', v_item.item_name, 'available', v_item.qty_on_hand, 'requestedDelta', p_quantity_delta)::text;
  end if;
  v_quantity := abs(p_quantity_delta);
  update public.inventory_item
     set qty_on_hand = qty_on_hand + p_quantity_delta
   where inventory_id = p_inventory_id;
  insert into public.stock_movement (
    inventory_id, supplier_id, employee_id, movement_type, quantity, unit_cost, reason
  ) values (
    p_inventory_id, p_supplier_id, v_employee_id, p_movement_type, v_quantity, p_unit_cost, p_reason
  );
  return jsonb_build_object(
    'inventoryId', p_inventory_id,
    'itemName', v_item.item_name,
    'quantity', v_item.qty_on_hand + p_quantity_delta
  );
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
  v_restored numeric;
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
  select e.employee_id into v_employee_id
    from public.employee e
    join public.role r on r.role_id = e.role_id
   where e.auth_user_id = p_auth_user_id
     and lower(e.status) = 'active'
     and lower(r.role_name) in ('owner', 'staff');
  if v_employee_id is null then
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
  if p_order_status = 'Preparing' and v_order_type = 'Delivery' and v_delivery_fee_confirmed is not true then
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

  if v_current_status = 'Pending Confirmation' and p_order_status = 'Preparing' then
    -- Items without recipes are deliberately ignored: they are visible as
    -- missing recipe configuration in the admin inventory page and consume
    -- no arbitrary ingredient stock.
    for v_requirement in
      select r.inventory_id, sum(r.qty_used * oi.quantity)::numeric as required_quantity
        from public.order_item oi
        join public.recipe r on r.item_id = oi.item_id
       where oi.order_id = p_order_id
       group by r.inventory_id
       order by r.inventory_id
    loop
      select * into v_item
        from public.inventory_item
       where inventory_id = v_requirement.inventory_id
         and is_active
       for update;
      if not found then
        raise exception 'The recipe references an inactive inventory item.' using errcode = '55000';
      end if;
      select sm.quantity into v_deducted
        from public.stock_movement sm
       where sm.order_id = p_order_id
         and sm.inventory_id = v_requirement.inventory_id
         and sm.movement_type = 'Stock Out'
       for update;
      if found then
        if v_deducted <> v_requirement.required_quantity then
          raise exception 'Existing Stock Out for % records quantity %, but the current recipe requirement is %.',
                  v_item.item_name, v_deducted, v_requirement.required_quantity
            using errcode = '22023';
        end if;
      elsif v_item.qty_on_hand < v_requirement.required_quantity then
         raise exception 'Insufficient % stock. Required: %, available: %.',
                v_item.item_name, v_requirement.required_quantity, v_item.qty_on_hand
          using errcode = '22003',
                detail = jsonb_build_object('itemName', v_item.item_name, 'required', v_requirement.required_quantity, 'available', v_item.qty_on_hand)::text;
      end if;
    end loop;
    for v_requirement in
      select r.inventory_id, sum(r.qty_used * oi.quantity)::numeric as required_quantity
        from public.order_item oi
        join public.recipe r on r.item_id = oi.item_id
       where oi.order_id = p_order_id
       group by r.inventory_id
       order by r.inventory_id
    loop
      select sm.quantity into v_deducted
        from public.stock_movement sm
       where sm.order_id = p_order_id
         and sm.inventory_id = v_requirement.inventory_id
         and sm.movement_type = 'Stock Out';
      if not found then
        update public.inventory_item
           set qty_on_hand = qty_on_hand - v_requirement.required_quantity
         where inventory_id = v_requirement.inventory_id;
        insert into public.stock_movement (inventory_id, employee_id, order_id, movement_type, quantity, reason)
        values (v_requirement.inventory_id, v_employee_id, p_order_id, 'Stock Out', v_requirement.required_quantity, 'Order entered Preparing');
      end if;
    end loop;
  elsif v_current_status = 'Preparing' and p_order_status = 'Cancelled' then
    for v_requirement in
      select sm.inventory_id, sum(sm.quantity)::numeric as restore_quantity
        from public.stock_movement sm
       where sm.order_id = p_order_id and sm.movement_type = 'Stock Out'
         and not exists (select 1 from public.stock_movement returned where returned.order_id = sm.order_id and returned.inventory_id = sm.inventory_id and returned.movement_type = 'Return')
       group by sm.inventory_id
       order by sm.inventory_id
    loop
      select * into v_item from public.inventory_item where inventory_id = v_requirement.inventory_id for update;
      if not found then raise exception 'The deducted inventory item no longer exists.' using errcode = '55000'; end if;
      update public.inventory_item set qty_on_hand = qty_on_hand + v_requirement.restore_quantity where inventory_id = v_requirement.inventory_id;
      insert into public.stock_movement (inventory_id, employee_id, order_id, movement_type, quantity, reason)
      values (v_requirement.inventory_id, v_employee_id, p_order_id, 'Return', v_requirement.restore_quantity, 'Cancelled order restoration');
    end loop;
  end if;

  if p_order_status = 'Completed' and v_completed_at is null then v_completed_at := now(); end if;
  update public.orders set order_status = p_order_status, completed_at = v_completed_at where order_id = p_order_id;
  return jsonb_build_object('orderId', p_order_id, 'orderStatus', p_order_status, 'completedAt', v_completed_at);
end;
$$;

revoke all on function public.set_order_status(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_order_status(uuid, uuid, text) to service_role;
