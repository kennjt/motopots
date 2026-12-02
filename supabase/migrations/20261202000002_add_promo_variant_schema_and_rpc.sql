-- Add the Promos variant schema and owner-only mutation RPC.
-- Order pricing is installed separately after this migration.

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
  v_seen_variant_ids uuid[] := array[]::uuid[];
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
       or pg_catalog.jsonb_typeof(v_variant->'variantName') <> 'string' then
      raise exception 'Invalid promotional variant payload.' using errcode = '22023';
    end if;
    if pg_catalog.btrim(v_variant->>'variantName') = ''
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
    if v_variant_id is null then
      raise exception 'Promotional variant does not exist.' using errcode = '22023';
    end if;
    v_promo_price := nullif(v_variant->>'promoPrice', '')::numeric;
    select item_id into v_item_id from public.item_variant where variant_id = v_variant_id;
    if v_item_id is null or v_item_id <> p_item_id then
      raise exception 'Promotional variant does not belong to this menu item.' using errcode = '42501';
    end if;
    if v_variant_id = any(v_seen_variant_ids) then
      raise exception 'Duplicate promotional variant entries are not allowed.' using errcode = '22023';
    end if;
    if v_promo_price is not null and not exists (
      select 1 from public.item_variant
      where variant_id = v_variant_id and v_promo_price > 0 and v_promo_price < price
    ) then
      raise exception 'Promotional price must be greater than zero and lower than the regular price.' using errcode = '22023';
    end if;
    v_seen_variant_ids := array_append(v_seen_variant_ids, v_variant_id);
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
