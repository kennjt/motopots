-- Permanently deletes one catalog item and only its owned child rows.
-- Order history is intentionally preserved: items/options referenced by an
-- order cause the whole operation to fail atomically instead of being removed.
create or replace function public.delete_menu_catalog_item(p_item_id uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'Only active Owners may manage the menu catalog.' using errcode = '42501';
  end if;

  if p_item_id is null then
    raise exception 'Menu item ID is required.' using errcode = '22023';
  end if;

  if not exists (select 1 from public.menu_item where item_id = p_item_id) then
    raise exception 'Menu item was not found.' using errcode = 'P0002';
  end if;

  -- Do not destroy historical order rows or their snapshots. The checks are
  -- before any DELETE so a failure cannot leave a partially deleted catalog.
  if exists (select 1 from public.order_item where item_id = p_item_id) then
    raise exception 'This menu item is referenced by order history and cannot be permanently deleted. Archive it instead.' using errcode = '23503';
  end if;
  if exists (
    select 1
    from public.order_item_option oio
    join public.item_option io on io.option_id = oio.option_id
    join public.option_group og on og.option_group_id = io.option_group_id
    where og.item_id = p_item_id
  ) then
    raise exception 'An option for this menu item is referenced by order history and cannot be permanently deleted.' using errcode = '23503';
  end if;

  delete from public.item_option
   where option_group_id in (select option_group_id from public.option_group where item_id = p_item_id);
  delete from public.option_group where item_id = p_item_id;
  delete from public.item_variant where item_id = p_item_id;
  delete from public.menu_item where item_id = p_item_id;

  if not found then
    raise exception 'Menu item was not deleted.' using errcode = 'P0002';
  end if;
  return p_item_id;
end;
$$;

revoke all on function public.delete_menu_catalog_item(uuid) from public, anon, authenticated;
grant execute on function public.delete_menu_catalog_item(uuid) to authenticated;
