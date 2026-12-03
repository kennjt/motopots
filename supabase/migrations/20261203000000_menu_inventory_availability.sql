-- Customer menu inventory availability and submission-time reservations.
-- Review and deploy manually; this migration is intentionally not applied here.

create table if not exists public.inventory_order_reservation (
  submission_id uuid not null,
  order_id uuid references public.orders(order_id) on delete cascade,
  inventory_id uuid not null references public.inventory_item(inventory_id) on delete cascade,
  reserved_quantity numeric not null check (reserved_quantity > 0),
  status text not null default 'reserved' check (status in ('reserved', 'consumed', 'released')),
  created_at timestamptz not null default now(),
  primary key (submission_id, inventory_id)
);

alter table public.inventory_order_reservation
  drop constraint if exists inventory_order_reservation_status_check;

alter table public.inventory_order_reservation
  add constraint inventory_order_reservation_status_check
  check (status in ('reserved', 'consumed', 'released'));

create index if not exists inventory_order_reservation_order_idx
  on public.inventory_order_reservation(order_id)
  where order_id is not null;

revoke all on table public.inventory_order_reservation from anon, authenticated;

create or replace function public.get_menu_inventory_availability(p_item_ids uuid[])
returns table (
  item_id uuid,
  inventory_id uuid,
  required_quantity numeric,
  available_quantity numeric
)
language sql
security definer
set search_path = ''
as $$
  select r.item_id,
         r.inventory_id,
         r.qty_used::numeric as required_quantity,
         greatest(
           coalesce(i.qty_on_hand, 0)
           - coalesce(sum(case
               when res.status = 'reserved'
                and o.order_status in ('Pending', 'Pending Confirmation')
               then res.reserved_quantity
               else 0
             end), 0),
           0
         ) as available_quantity
    from public.recipe r
    left join public.inventory_item i on i.inventory_id = r.inventory_id and i.is_active
    left join public.inventory_order_reservation res on res.inventory_id = r.inventory_id
    left join public.orders o on o.order_id = res.order_id
   where p_item_ids is null or r.item_id = any(p_item_ids)
   group by r.item_id, r.inventory_id, r.qty_used, i.qty_on_hand
   order by r.item_id, r.inventory_id;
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
  if p_auth_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  v_submission_id := (p_request->>'idempotencyKey')::uuid;
  perform pg_advisory_xact_lock(hashtextextended('motopots-submission-' || v_submission_id::text, 0));

  -- A retry of an already-created submission must not create another hold.
  if exists (
    select 1
      from public.inventory_order_reservation
     where submission_id = v_submission_id
  ) then
    return;
  end if;

  for v_item in select value from jsonb_array_elements(p_request->'items') loop
    if coalesce(v_item->>'menuItemId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
       or coalesce(v_item->>'quantity', '') !~ '^[0-9]+$' then
      raise exception 'Invalid catalog ID or quantity.' using errcode = '22023';
    end if;
    v_item_id := (v_item->>'menuItemId')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    if v_quantity < 1 or v_quantity > 99 then
      raise exception 'Invalid item quantity.' using errcode = '22023';
    end if;
    if not exists (
      select 1
        from public.recipe
       where item_id = v_item_id
    ) then
      raise exception 'A recipe is required before this menu item can be ordered.'
        using errcode = '22023';
    end if;
  end loop;

  -- Lock in inventory-id order so concurrent submissions serialize safely.
  for v_requirement in
    select r.inventory_id,
           sum(r.qty_used * (value->>'quantity')::numeric)::numeric as required_quantity
      from jsonb_array_elements(p_request->'items') item(value)
      join public.recipe r on r.item_id = (value->>'menuItemId')::uuid
     group by r.inventory_id
     order by r.inventory_id
  loop
    perform pg_advisory_xact_lock(hashtextextended('motopots-inventory-' || v_requirement.inventory_id::text, 0));
    select * into v_item_row
      from public.inventory_item
     where inventory_id = v_requirement.inventory_id
       and is_active
     for update;
    if not found then
      raise exception 'A required inventory ingredient is unavailable.' using errcode = '22003';
    end if;

    select coalesce(sum(reservation_row.reserved_quantity), 0) into v_reserved
      from public.inventory_order_reservation reservation_row
     where reservation_row.inventory_id = v_requirement.inventory_id
       and reservation_row.status = 'reserved'
       and exists (
         select 1
           from public.orders reserved_order
          where reserved_order.order_id = reservation_row.order_id
            and reserved_order.order_status in ('Pending', 'Pending Confirmation')
       );
    if v_item_row.qty_on_hand - v_reserved < v_requirement.required_quantity then
      raise exception 'Insufficient ingredient stock.' using errcode = '22003';
    end if;

    insert into public.inventory_order_reservation (submission_id, inventory_id, reserved_quantity)
    values (v_submission_id, v_requirement.inventory_id, v_requirement.required_quantity);
  end loop;
end;
$$;

-- Keep preparation stock checks aligned with customer reservations. The
-- physical Stock Out and Return movements remain owned by set_order_status.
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
    -- Items without recipes are deliberately ignored here for legacy orders;
    -- new customer submissions are rejected by the reservation wrapper.
    for v_requirement in
      select r.inventory_id, sum(r.qty_used * oi.quantity)::numeric as required_quantity
        from public.order_item oi
        join public.recipe r on r.item_id = oi.item_id
       where oi.order_id = p_order_id
       group by r.inventory_id
       order by r.inventory_id
    loop
      perform pg_advisory_xact_lock(hashtextextended('motopots-inventory-' || v_requirement.inventory_id::text, 0));
      select * into v_item
        from public.inventory_item
       where inventory_id = v_requirement.inventory_id
         and is_active
       for update;
      if not found then
        raise exception 'The recipe references an inactive inventory item.' using errcode = '55000';
      end if;

      select coalesce(sum(reservation_row.reserved_quantity), 0)
        into v_reserved
        from public.inventory_order_reservation reservation_row
        join public.orders reserved_order on reserved_order.order_id = reservation_row.order_id
       where reservation_row.inventory_id = v_requirement.inventory_id
         and reservation_row.order_id is distinct from p_order_id
         and reservation_row.status = 'reserved'
         and reserved_order.order_status in ('Pending', 'Pending Confirmation');
      if v_item.qty_on_hand - v_reserved < v_requirement.required_quantity then
        raise exception 'Insufficient % stock after pending customer reservations. Required: %, available: %.',
                v_item.item_name, v_requirement.required_quantity, v_item.qty_on_hand - v_reserved
          using errcode = '22003',
                detail = jsonb_build_object('itemName', v_item.item_name, 'required', v_requirement.required_quantity, 'available', v_item.qty_on_hand - v_reserved)::text;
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

-- The existing set_order_status function owns physical Stock Out and Return
-- movements. This trigger only advances reservation state after those writes
-- have succeeded in the same transaction.
create or replace function public.sync_inventory_order_reservations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.order_status = 'Preparing'
     and old.order_status is distinct from new.order_status then
    if exists (
      select 1
        from public.inventory_order_reservation reservation
       where reservation.order_id = new.order_id
         and reservation.status = 'reserved'
    ) and not exists (
      select 1
        from public.stock_movement movement
       where movement.order_id = new.order_id
         and movement.movement_type = 'Stock Out'
    ) then
      raise exception 'Preparing order inventory deduction was not recorded.' using errcode = '55000';
    end if;

    update public.inventory_order_reservation
       set status = 'consumed'
     where order_id = new.order_id
       and status = 'reserved';
  elsif new.order_status = 'Cancelled'
        and old.order_status is distinct from new.order_status then
    if exists (
      select 1
        from public.stock_movement movement
       where movement.order_id = new.order_id
         and movement.movement_type = 'Stock Out'
    ) and not exists (
      select 1
        from public.stock_movement movement
       where movement.order_id = new.order_id
         and movement.movement_type = 'Return'
    ) then
      raise exception 'Cancelled order inventory restoration was not recorded.' using errcode = '55000';
    end if;

    update public.inventory_order_reservation
       set status = 'released'
     where order_id = new.order_id
       and status in ('reserved', 'consumed');
  end if;
  return new;
end;
$$;

revoke all on function public.sync_inventory_order_reservations() from public, anon, authenticated;

drop trigger if exists sync_inventory_order_reservations on public.orders;

create trigger sync_inventory_order_reservations
after update of order_status on public.orders
for each row
when (old.order_status is distinct from new.order_status)
execute function public.sync_inventory_order_reservations();

revoke all on function public.reserve_customer_order_inventory(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.reserve_customer_order_inventory(uuid, jsonb) to service_role;

-- Wrap the existing promotional-pricing implementation so its validated order
-- creation and payment behavior remain unchanged while reservations are made
-- in the same transaction.
alter function public.submit_customer_order(uuid, jsonb)
  rename to submit_customer_order_with_pricing;

revoke all on function public.submit_customer_order_with_pricing(uuid, jsonb)
  from public, anon, authenticated, service_role;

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
  v_result jsonb;
  v_order_id uuid;
begin
  perform public.reserve_customer_order_inventory(p_auth_user_id, p_request);
  v_result := public.submit_customer_order_with_pricing(p_auth_user_id, p_request);
  v_order_id := nullif(v_result->>'orderId', '')::uuid;
  if v_order_id is not null then
    update public.inventory_order_reservation
       set order_id = v_order_id
     where submission_id = (p_request->>'idempotencyKey')::uuid
       and status = 'reserved';
  end if;
  return v_result;
end;
$$;

revoke all on function public.submit_customer_order(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_customer_order(uuid, jsonb) to service_role;
