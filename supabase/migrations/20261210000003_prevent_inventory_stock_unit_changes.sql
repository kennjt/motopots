-- Keep an inventory item's stock unit immutable after insertion.
-- Changing units requires a dedicated conversion workflow so existing numeric
-- quantities, recipes, and movement history are not silently reinterpreted.

create or replace function public.prevent_inventory_stock_unit_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.unit is distinct from new.unit then
    raise exception 'Changing an existing inventory stock unit requires a dedicated conversion workflow.'
      using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists inventory_item_stock_unit_immutable on public.inventory_item;
create trigger inventory_item_stock_unit_immutable
before update on public.inventory_item
for each row
execute function public.prevent_inventory_stock_unit_change();

-- This function is invoked by the trigger, not exposed as an application RPC.
revoke all on function public.prevent_inventory_stock_unit_change() from public, anon, authenticated, service_role;
