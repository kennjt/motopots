-- Menu catalog access hardening and public image storage.
-- Review and apply manually; this file is intentionally not executed by Codex.

-- Keep customer and Staff reads available while removing privileges that are
-- never required by the browser clients. Existing Owner-only RLS policies are
-- intentionally preserved.
revoke truncate, references, trigger
  on table public.category, public.menu_item, public.item_variant,
    public.option_group, public.item_option
  from anon, authenticated;

revoke insert, update, delete
  on table public.category, public.menu_item, public.item_variant,
    public.option_group, public.item_option
  from anon;

-- Public menu images are readable through the public bucket URL. Only the
-- existing active-Owner authorization helper may manage objects.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'menu-images',
  'menu-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do nothing;

drop policy if exists "Active owners can view menu images" on storage.objects;
create policy "Active owners can view menu images"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'menu-images'
    and (select public.is_owner())
  );

drop policy if exists "Active owners can upload menu images" on storage.objects;
create policy "Active owners can upload menu images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'menu-images'
    and (select public.is_owner())
  );

drop policy if exists "Active owners can update menu images" on storage.objects;
create policy "Active owners can update menu images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'menu-images'
    and (select public.is_owner())
  )
  with check (
    bucket_id = 'menu-images'
    and (select public.is_owner())
  );

drop policy if exists "Active owners can delete menu images" on storage.objects;
create policy "Active owners can delete menu images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'menu-images'
    and (select public.is_owner())
  );

-- Atomic menu-item save. The function is deliberately SECURITY INVOKER so
-- the existing table RLS remains in force; the explicit Owner check prevents
-- Staff from invoking catalog writes even if table policies change later.
create or replace function public.save_menu_catalog_item(
  p_item_id uuid,
  p_category_id uuid,
  p_item_name text,
  p_description text,
  p_photo text,
  p_is_available boolean,
  p_variants jsonb,
  p_variant_ids_to_archive jsonb,
  p_option_groups jsonb,
  p_option_ids_to_archive jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item_id uuid;
  v_variant jsonb;
  v_group jsonb;
  v_option jsonb;
  v_variant_id uuid;
  v_group_id uuid;
  v_option_id uuid;
  v_count integer;
  v_min_selections numeric;
  v_max_selections numeric;
begin
  if not public.is_owner() then
    raise exception 'Only active Owners may manage the menu catalog.' using errcode = '42501';
  end if;

  -- Validate the complete payload before performing any writes. The casts in
  -- this block are intentionally reached only after the JSON shape/type checks.
  if p_item_name is null or pg_catalog.btrim(p_item_name) = '' then
    raise exception 'Menu item name is required.' using errcode = '22023';
  end if;
  if p_is_available is null then
    raise exception 'Menu item availability is required.' using errcode = '22023';
  end if;
  if p_category_id is null then
    raise exception 'Category ID is required.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.category where category_id = p_category_id) then
    raise exception 'Category does not exist.' using errcode = '22023';
  end if;

  if p_variants is null or pg_catalog.jsonb_typeof(p_variants) <> 'array' then
    raise exception 'Variants must be a JSON array.' using errcode = '22023';
  end if;
  if p_variant_ids_to_archive is null or pg_catalog.jsonb_typeof(p_variant_ids_to_archive) <> 'array' then
    raise exception 'Variant archive IDs must be a JSON array.' using errcode = '22023';
  end if;
  if p_option_groups is null or pg_catalog.jsonb_typeof(p_option_groups) <> 'array' then
    raise exception 'Option groups must be a JSON array.' using errcode = '22023';
  end if;
  if p_option_ids_to_archive is null or pg_catalog.jsonb_typeof(p_option_ids_to_archive) <> 'array' then
    raise exception 'Option archive IDs must be a JSON array.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_variants) as payload(value)
    where pg_catalog.jsonb_typeof(payload.value) <> 'object'
  ) then
    raise exception 'Each variant must be a JSON object.' using errcode = '22023';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_option_groups) as payload(value)
    where pg_catalog.jsonb_typeof(payload.value) <> 'object'
  ) then
    raise exception 'Each option group must be a JSON object.' using errcode = '22023';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_variants) as payload(value)
    where not (payload.value ? 'name')
       or not (payload.value ? 'price')
       or pg_catalog.btrim(payload.value->>'name') = ''
       or pg_catalog.jsonb_typeof(payload.value->'name') <> 'string'
       or pg_catalog.jsonb_typeof(payload.value->'price') <> 'number'
       or (payload.value->>'price')::numeric < 0
       or (payload.value ? 'available' and pg_catalog.jsonb_typeof(payload.value->'available') <> 'boolean')
       or (payload.value ? 'sortOrder' and (
         pg_catalog.jsonb_typeof(payload.value->'sortOrder') <> 'number'
         or (payload.value->>'sortOrder')::numeric % 1 <> 0
         or (payload.value->>'sortOrder')::numeric < 0
       ))
       or (payload.value ? 'id' and pg_catalog.jsonb_typeof(payload.value->'id') not in ('null', 'string'))
       or (payload.value ? 'id' and pg_catalog.btrim(payload.value->>'id') = '')
       or (pg_catalog.nullif(payload.value->>'id', '') is not null
         and payload.value->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  ) then
    raise exception 'Invalid variant payload.' using errcode = '22023';
  end if;

  select count(*) into v_count
  from (
    select lower(payload.value->>'name') as name
    from pg_catalog.jsonb_array_elements(p_variants) as payload(value)
    group by lower(payload.value->>'name')
    having count(*) > 1
  ) duplicate_names;
  if v_count > 0 then
    raise exception 'Duplicate variant names are not allowed.' using errcode = '23505';
  end if;

  select count(*) into v_count
  from (
    select lower(payload.value->>'id') as id
    from pg_catalog.jsonb_array_elements(p_variants) as payload(value)
    where pg_catalog.nullif(payload.value->>'id', '') is not null
    group by lower(payload.value->>'id')
    having count(*) > 1
  ) duplicate_ids;
  if v_count > 0 then
    raise exception 'Duplicate variant IDs are not allowed.' using errcode = '23505';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements_text(p_variant_ids_to_archive) as archive(id)
    where archive.id is null
       or archive.id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'Variant archive IDs must be valid UUIDs.' using errcode = '22023';
  end if;
  select count(*) into v_count
  from (
    select lower(archive.id) as id
    from pg_catalog.jsonb_array_elements_text(p_variant_ids_to_archive) as archive(id)
    group by lower(archive.id)
    having count(*) > 1
  ) duplicate_archive_ids;
  if v_count > 0 then
    raise exception 'Duplicate variant archive IDs are not allowed.' using errcode = '23505';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_variants) as payload(value)
    join pg_catalog.jsonb_array_elements_text(p_variant_ids_to_archive) as archive(id)
      on lower(archive.id) = lower(payload.value->>'id')
  ) then
    raise exception 'A variant cannot be active and archived in the same payload.' using errcode = '23514';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_option_groups) as group_payload(value)
    where not (group_payload.value ? 'name')
       or not (group_payload.value ? 'selectionType')
       or pg_catalog.btrim(group_payload.value->>'name') = ''
       or pg_catalog.jsonb_typeof(group_payload.value->'name') <> 'string'
       or group_payload.value->>'selectionType' not in ('SINGLE', 'MULTIPLE')
       or pg_catalog.jsonb_typeof(group_payload.value->'selectionType') <> 'string'
       or (group_payload.value ? 'required' and pg_catalog.jsonb_typeof(group_payload.value->'required') <> 'boolean')
       or (group_payload.value ? 'sortOrder' and (
         pg_catalog.jsonb_typeof(group_payload.value->'sortOrder') <> 'number'
         or (group_payload.value->>'sortOrder')::numeric % 1 <> 0
         or (group_payload.value->>'sortOrder')::numeric < 0
       ))
       or (group_payload.value ? 'id' and pg_catalog.jsonb_typeof(group_payload.value->'id') not in ('null', 'string'))
       or (group_payload.value ? 'id' and pg_catalog.btrim(group_payload.value->>'id') = '')
       or (pg_catalog.nullif(group_payload.value->>'id', '') is not null
         and group_payload.value->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
       or not (group_payload.value ? 'options')
       or pg_catalog.jsonb_typeof(group_payload.value->'options') <> 'array'
  ) then
    raise exception 'Invalid option group payload.' using errcode = '22023';
  end if;

  for v_group in select value from pg_catalog.jsonb_array_elements(p_option_groups) loop
    if (v_group ? 'minSelections' and pg_catalog.jsonb_typeof(v_group->'minSelections') <> 'number')
       or (v_group ? 'maxSelections' and pg_catalog.jsonb_typeof(v_group->'maxSelections') not in ('number', 'null')) then
      raise exception 'Invalid selection limits.' using errcode = '22023';
    end if;
    v_min_selections := coalesce((v_group->>'minSelections')::numeric, 0);
    v_max_selections := nullif(v_group->>'maxSelections', '')::numeric;
    if v_min_selections < 0 or v_min_selections % 1 <> 0
       or (v_max_selections is not null and (v_max_selections < 0 or v_max_selections % 1 <> 0))
       or (v_max_selections is not null and v_max_selections < v_min_selections) then
      raise exception 'Invalid selection limits.' using errcode = '22023';
    end if;

    if exists (
      select 1
      from pg_catalog.jsonb_array_elements(v_group->'options') as option_payload(value)
      where pg_catalog.jsonb_typeof(option_payload.value) <> 'object'
         or not (option_payload.value ? 'name')
         or not (option_payload.value ? 'extraPrice')
         or pg_catalog.jsonb_typeof(option_payload.value->'name') <> 'string'
         or pg_catalog.btrim(option_payload.value->>'name') = ''
         or pg_catalog.jsonb_typeof(option_payload.value->'extraPrice') <> 'number'
         or (option_payload.value->>'extraPrice')::numeric < 0
         or (option_payload.value ? 'available' and pg_catalog.jsonb_typeof(option_payload.value->'available') <> 'boolean')
         or (option_payload.value ? 'sortOrder' and (
           pg_catalog.jsonb_typeof(option_payload.value->'sortOrder') <> 'number'
           or (option_payload.value->>'sortOrder')::numeric % 1 <> 0
           or (option_payload.value->>'sortOrder')::numeric < 0
         ))
         or (option_payload.value ? 'id' and pg_catalog.jsonb_typeof(option_payload.value->'id') not in ('null', 'string'))
         or (option_payload.value ? 'id' and pg_catalog.btrim(option_payload.value->>'id') = '')
         or (pg_catalog.nullif(option_payload.value->>'id', '') is not null
           and option_payload.value->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    ) then
      raise exception 'Invalid option payload.' using errcode = '22023';
    end if;
  end loop;

  select count(*) into v_count
  from (
    select lower(group_payload.value->>'name') as name
    from pg_catalog.jsonb_array_elements(p_option_groups) as group_payload(value)
    group by lower(group_payload.value->>'name')
    having count(*) > 1
  ) duplicate_group_names;
  if v_count > 0 then
    raise exception 'Duplicate option group names are not allowed.' using errcode = '23505';
  end if;

  select count(*) into v_count
  from (
    select lower(group_payload.value->>'id') as id
    from pg_catalog.jsonb_array_elements(p_option_groups) as group_payload(value)
    where pg_catalog.nullif(group_payload.value->>'id', '') is not null
    group by lower(group_payload.value->>'id')
    having count(*) > 1
  ) duplicate_group_ids;
  if v_count > 0 then
    raise exception 'Duplicate option group IDs are not allowed.' using errcode = '23505';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_option_groups) as group_payload(value)
    where exists (
      select 1
      from (
        select lower(option_payload.value->>'name') as name
        from pg_catalog.jsonb_array_elements(group_payload.value->'options') as option_payload(value)
        group by lower(option_payload.value->>'name')
        having count(*) > 1
      ) duplicate_option_names
    )
  ) then
    raise exception 'Duplicate option names are not allowed within a group.' using errcode = '23505';
  end if;

  select count(*) into v_count
  from (
    select lower(option_payload.value->>'id') as id
    from pg_catalog.jsonb_array_elements(p_option_groups) as group_payload(value)
    cross join pg_catalog.jsonb_array_elements(group_payload.value->'options') as option_payload(value)
    where pg_catalog.nullif(option_payload.value->>'id', '') is not null
    group by lower(option_payload.value->>'id')
    having count(*) > 1
  ) duplicate_option_ids;
  if v_count > 0 then
    raise exception 'Duplicate option IDs are not allowed.' using errcode = '23505';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements_text(p_option_ids_to_archive) as archive(id)
    where archive.id is null
       or archive.id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'Option archive IDs must be valid UUIDs.' using errcode = '22023';
  end if;
  select count(*) into v_count
  from (
    select lower(archive.id) as id
    from pg_catalog.jsonb_array_elements_text(p_option_ids_to_archive) as archive(id)
    group by lower(archive.id)
    having count(*) > 1
  ) duplicate_archive_ids;
  if v_count > 0 then
    raise exception 'Duplicate option archive IDs are not allowed.' using errcode = '23505';
  end if;
  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_option_groups) as group_payload(value)
    cross join pg_catalog.jsonb_array_elements(group_payload.value->'options') as option_payload(value)
    join pg_catalog.jsonb_array_elements_text(p_option_ids_to_archive) as archive(id)
      on lower(archive.id) = lower(option_payload.value->>'id')
  ) then
    raise exception 'An option cannot be active and archived in the same payload.' using errcode = '23514';
  end if;

  -- Existing-record ownership preflight. This section must remain before the
  -- first catalog INSERT or UPDATE so invalid child IDs cannot leave a parent
  -- row written before the function raises an exception.
  for v_variant in
    select value
    from pg_catalog.jsonb_array_elements(p_variants)
  loop
    if pg_catalog.nullif(v_variant->>'id', '') is not null then
      if p_item_id is null then
        raise exception 'Preflight: new menu items cannot reference existing variants.'
          using errcode = '22023';
      end if;

      v_variant_id := (v_variant->>'id')::uuid;
      if not exists (
        select 1
        from public.item_variant
        where variant_id = v_variant_id
          and item_id = p_item_id
      ) then
        raise exception 'Preflight: variant ID does not exist for this menu item.'
          using errcode = '42501';
      end if;
    end if;
  end loop;

  for v_variant_id in
    select value::uuid
    from pg_catalog.jsonb_array_elements_text(p_variant_ids_to_archive)
  loop
    if p_item_id is null then
      raise exception 'Preflight: new menu items cannot archive existing variants.'
        using errcode = '22023';
    end if;

    if not exists (
      select 1
      from public.item_variant
      where variant_id = v_variant_id
        and item_id = p_item_id
    ) then
      raise exception 'Preflight: variant archive ID does not belong to this menu item.'
        using errcode = '42501';
    end if;
  end loop;

  for v_group in
    select value
    from pg_catalog.jsonb_array_elements(p_option_groups)
  loop
    v_group_id := pg_catalog.nullif(v_group->>'id', '')::uuid;

    if v_group_id is not null then
      if p_item_id is null then
        raise exception 'Preflight: new menu items cannot reference existing option groups.'
          using errcode = '22023';
      end if;

      if not exists (
        select 1
        from public.option_group
        where option_group_id = v_group_id
          and item_id = p_item_id
      ) then
        raise exception 'Preflight: option group ID does not belong to this menu item.'
          using errcode = '42501';
      end if;
    end if;

    for v_option in
      select value
      from pg_catalog.jsonb_array_elements(v_group->'options')
    loop
      if pg_catalog.nullif(v_option->>'id', '') is not null then
        if p_item_id is null then
          raise exception 'Preflight: new menu items cannot reference existing options.'
            using errcode = '22023';
        end if;

        if v_group_id is null then
          raise exception 'Preflight: existing options require an existing destination group.'
            using errcode = '22023';
        end if;

        v_option_id := (v_option->>'id')::uuid;
        if not exists (
          select 1
          from public.item_option io
          join public.option_group current_group
            on current_group.option_group_id = io.option_group_id
          where io.option_id = v_option_id
            and current_group.item_id = p_item_id
        ) then
          raise exception 'Preflight: option ID does not belong to this menu item.'
            using errcode = '42501';
        end if;

        if not exists (
          select 1
          from public.option_group destination_group
          where destination_group.option_group_id = v_group_id
            and destination_group.item_id = p_item_id
        ) then
          raise exception 'Preflight: option destination group does not belong to this menu item.'
            using errcode = '42501';
        end if;
      end if;
    end loop;
  end loop;

  for v_option_id in
    select value::uuid
    from pg_catalog.jsonb_array_elements_text(p_option_ids_to_archive)
  loop
    if p_item_id is null then
      raise exception 'Preflight: new menu items cannot archive existing options.'
        using errcode = '22023';
    end if;

    if not exists (
      select 1
      from public.item_option io
      join public.option_group current_group
        on current_group.option_group_id = io.option_group_id
      where io.option_id = v_option_id
        and current_group.item_id = p_item_id
    ) then
      raise exception 'Preflight: option archive ID does not belong to this menu item.'
        using errcode = '42501';
    end if;
  end loop;

  if p_item_id is null then
    insert into public.menu_item (category_id, item_name, description, photo, is_available)
    values (p_category_id, p_item_name, p_description, p_photo, p_is_available)
    returning item_id into v_item_id;
  else
    update public.menu_item
       set category_id = p_category_id,
           item_name = p_item_name,
           description = p_description,
           photo = p_photo,
           is_available = p_is_available,
           updated_at = pg_catalog.now()
     where item_id = p_item_id
     returning item_id into v_item_id;
    if v_item_id is null then
      raise exception 'Menu item was not found.' using errcode = 'P0002';
    end if;
  end if;

  for v_variant in select value from pg_catalog.jsonb_array_elements(coalesce(p_variants, '[]'::jsonb)) loop
    v_variant_id := nullif(v_variant->>'id', '')::uuid;
    if v_variant_id is null then
      insert into public.item_variant (item_id, variant_name, price, is_available)
      values (v_item_id, v_variant->>'name', (v_variant->>'price')::numeric, coalesce((v_variant->>'available')::boolean, true));
    else
      if not exists (select 1 from public.item_variant where variant_id = v_variant_id) then
        raise exception 'Variant ID does not exist.' using errcode = '22023';
      end if;
      if not exists (select 1 from public.item_variant where variant_id = v_variant_id and item_id = v_item_id) then
        raise exception 'Variant does not belong to this menu item.' using errcode = '42501';
      end if;
      update public.item_variant
         set variant_name = v_variant->>'name',
             price = (v_variant->>'price')::numeric,
             is_available = coalesce((v_variant->>'available')::boolean, true)
       where variant_id = v_variant_id and item_id = v_item_id;
    end if;
  end loop;

  for v_variant_id in select value::uuid from pg_catalog.jsonb_array_elements_text(coalesce(p_variant_ids_to_archive, '[]'::jsonb)) loop
    if not exists (select 1 from public.item_variant where variant_id = v_variant_id) then
      raise exception 'Variant archive ID does not exist.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.item_variant where variant_id = v_variant_id and item_id = v_item_id) then
      raise exception 'Variant archive ID does not belong to this menu item.' using errcode = '42501';
    end if;
  end loop;

  update public.item_variant
     set is_available = false
   where item_id = v_item_id
     and variant_id in (
       select value::uuid from pg_catalog.jsonb_array_elements_text(coalesce(p_variant_ids_to_archive, '[]'::jsonb))
     );

  for v_group in select value from pg_catalog.jsonb_array_elements(coalesce(p_option_groups, '[]'::jsonb)) loop
    v_group_id := nullif(v_group->>'id', '')::uuid;
    if v_group_id is null then
      insert into public.option_group (item_id, group_name, selection_type, is_required, min_selections, max_selections, sort_order)
      values (v_item_id, v_group->>'name', v_group->>'selectionType', coalesce((v_group->>'required')::boolean, false), coalesce((v_group->>'minSelections')::integer, 0), nullif(v_group->>'maxSelections', '')::integer, coalesce((v_group->>'sortOrder')::integer, 0))
      returning option_group_id into v_group_id;
    else
      if not exists (select 1 from public.option_group where option_group_id = v_group_id) then
        raise exception 'Option group ID does not exist.' using errcode = '22023';
      end if;
      if not exists (select 1 from public.option_group where option_group_id = v_group_id and item_id = v_item_id) then
        raise exception 'Option group does not belong to this menu item.' using errcode = '42501';
      end if;
      update public.option_group
         set group_name = v_group->>'name',
             selection_type = v_group->>'selectionType',
             is_required = coalesce((v_group->>'required')::boolean, false),
             min_selections = coalesce((v_group->>'minSelections')::integer, 0),
             max_selections = nullif(v_group->>'maxSelections', '')::integer,
             sort_order = coalesce((v_group->>'sortOrder')::integer, 0)
       where option_group_id = v_group_id and item_id = v_item_id;
    end if;

    for v_option in select value from pg_catalog.jsonb_array_elements(coalesce(v_group->'options', '[]'::jsonb)) loop
      v_option_id := nullif(v_option->>'id', '')::uuid;
      if v_option_id is null then
        insert into public.item_option (option_group_id, option_name, extra_price, is_available, sort_order)
        values (v_group_id, v_option->>'name', (v_option->>'extraPrice')::numeric, coalesce((v_option->>'available')::boolean, true), coalesce((v_option->>'sortOrder')::integer, 0));
      else
        if not exists (select 1 from public.item_option where option_id = v_option_id) then
          raise exception 'Option ID does not exist.' using errcode = '22023';
        end if;
        if not exists (
          select 1
            from public.item_option io
            join public.option_group og on og.option_group_id = io.option_group_id
           where io.option_id = v_option_id and og.item_id = v_item_id
        ) then
          raise exception 'Option does not belong to this menu item.' using errcode = '42501';
        end if;
        if not exists (select 1 from public.option_group where option_group_id = v_group_id and item_id = v_item_id) then
          raise exception 'Option destination group does not belong to this menu item.' using errcode = '42501';
        end if;
        update public.item_option
           set option_group_id = v_group_id,
               option_name = v_option->>'name',
               extra_price = (v_option->>'extraPrice')::numeric,
               is_available = coalesce((v_option->>'available')::boolean, true),
               sort_order = coalesce((v_option->>'sortOrder')::integer, 0)
         where option_id = v_option_id;
      end if;
    end loop;
  end loop;

  for v_option_id in select value::uuid from pg_catalog.jsonb_array_elements_text(coalesce(p_option_ids_to_archive, '[]'::jsonb)) loop
    if not exists (select 1 from public.item_option where option_id = v_option_id) then
      raise exception 'Option archive ID does not exist.' using errcode = '22023';
    end if;
    if not exists (
      select 1
        from public.item_option io
        join public.option_group og on og.option_group_id = io.option_group_id
       where io.option_id = v_option_id and og.item_id = v_item_id
    ) then
      raise exception 'Option archive ID does not belong to this menu item.' using errcode = '42501';
    end if;
  end loop;

  update public.item_option
     set is_available = false
   where option_id in (
     select value::uuid from pg_catalog.jsonb_array_elements_text(coalesce(p_option_ids_to_archive, '[]'::jsonb))
   )
   and exists (
     select 1 from public.option_group og
      where og.option_group_id = public.item_option.option_group_id
        and og.item_id = v_item_id
   );

  return v_item_id;
end;
$$;

revoke all on function public.save_menu_catalog_item(uuid, uuid, text, text, text, boolean, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.save_menu_catalog_item(uuid, uuid, text, text, text, boolean, jsonb, jsonb, jsonb, jsonb)
  to authenticated;
