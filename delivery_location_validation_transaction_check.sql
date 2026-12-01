-- Temporary, non-deployable validation harness.
-- Run only manually with psql if explicitly approved; this file is not a migration.
-- The migration is included unmodified from its current path.

BEGIN;

-- Persist PSGC identifiers and validate delivery locations inside the order RPC.
-- This is a forward migration; existing free-form delivery.address values are preserved.
-- This migration does not capture a rollback backup. Before deployment, save the
-- exact pg_get_functiondef() output for all three target RPCs as a deployment
-- artifact. Rollback requires restoring those saved definitions, then revoking
-- EXECUTE on the validator from service_role.
-- Leave the nullable PSGC columns, address_details, and index in place so structured
-- addresses written after deployment are not deleted. Do not blindly drop the new columns.

do $do$
declare
  v_existing record;
  v_column record;
begin
  for v_column in
    select *
      from (values
        ('region_code'::text, 'text'::regtype),
        ('province_code'::text, 'text'::regtype),
        ('city_municipality_code'::text, 'text'::regtype),
        ('barangay_code'::text, 'text'::regtype),
        ('address_details'::text, 'jsonb'::regtype)
      ) as expected(column_name, expected_type)
  loop
    select a.atttypid, a.attnotnull, d.oid as default_oid, a.attidentity, a.attgenerated
      into v_existing
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where n.nspname = 'public'
       and c.relname = 'delivery'
       and a.attname = v_column.column_name
       and a.attnum > 0
       and not a.attisdropped;

    if found and (
      v_existing.atttypid <> v_column.expected_type
      or v_existing.attnotnull
      or v_existing.default_oid is not null
      or v_existing.attidentity <> ''
      or v_existing.attgenerated <> ''
    ) then
      raise exception 'public.delivery.% already exists with an incompatible definition.', v_column.column_name;
    end if;
  end loop;
end;
$do$;

alter table public.delivery
  add column if not exists region_code text,
  add column if not exists province_code text,
  add column if not exists city_municipality_code text,
  add column if not exists barangay_code text,
  add column if not exists address_details jsonb;

do $do$
declare
  v_column record;
begin
  for v_column in
    select *
      from (values
        ('region_code'::text, 'text'::regtype),
        ('province_code'::text, 'text'::regtype),
        ('city_municipality_code'::text, 'text'::regtype),
        ('barangay_code'::text, 'text'::regtype),
        ('address_details'::text, 'jsonb'::regtype)
      ) as expected(column_name, expected_type)
  loop
    if not exists (
      select 1
        from pg_attribute a
        join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace
        left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
       where n.nspname = 'public'
         and c.relname = 'delivery'
         and a.attname = v_column.column_name
         and a.attnum > 0
         and not a.attisdropped
         and a.atttypid = v_column.expected_type
         and not a.attnotnull
         and d.oid is null
         and a.attidentity = ''
         and a.attgenerated = ''
    ) then
      raise exception 'public.delivery.% must be nullable text without an automatic default.', v_column.column_name;
    end if;
  end loop;
end;
$do$;

create index if not exists delivery_location_codes_idx
  on public.delivery (city_municipality_code, barangay_code);

create or replace function public.validate_customer_delivery_address(p_address jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_city_municipality_code text := p_address->>'cityCode';
  v_barangay_code text := p_address->>'barangayCode';
  v_barangay_name text := p_address->>'barangay';
begin
  if jsonb_typeof(p_address) is distinct from 'object'
     or p_address->>'regionCode' is distinct from '050000000'
     or p_address->>'provinceCode' is distinct from '051700000'
     or lower(trim(coalesce(p_address->>'region', ''))) not in ('region v (bicol region)', 'region v – bicol region')
     or lower(trim(coalesce(p_address->>'province', ''))) <> 'camarines sur'
     or coalesce(trim(p_address->>'houseNumber'), '') = ''
     or coalesce(trim(p_address->>'street'), '') = ''
     or coalesce(trim(p_address->>'label'), '') = ''
     or nullif(trim(p_address->>'city'), '') is null
     or nullif(trim(v_barangay_name), '') is null
     or nullif(trim(v_city_municipality_code), '') is null
     or nullif(trim(v_barangay_code), '') is null then
    raise exception 'The delivery address is incomplete or outside the supported area.' using errcode = '22023';
  end if;

  if not exists (
    select 1
      from (values
        ('0501734000', 'sipocot'),
        ('0501719000', 'lupi'),
        ('0501718000', 'libmanan')
      ) as municipalities(city_municipality_code, municipality_name)
     where municipalities.city_municipality_code = v_city_municipality_code
        and municipalities.municipality_name = p_address->>'city'
  ) then
    raise exception 'The delivery municipality is not supported.' using errcode = '22023';
  end if;

  if not exists (
    select 1
      from (values
        ('0501734000','0501734001','Aldezar'),('0501734000','0501734002','Alteza'),('0501734000','0501734003','Anib'),
        ('0501734000','0501734004','Awayan'),('0501734000','0501734005','Azucena'),('0501734000','0501734006','Bagong Sirang'),
        ('0501734000','0501734007','Binahian'),('0501734000','0501734008','Bolo Sur'),('0501734000','0501734009','Bolo Norte'),
        ('0501734000','0501734010','Bulan'),('0501734000','0501734011','Bulawan'),('0501734000','0501734012','Cabuyao'),
        ('0501734000','0501734013','Caima'),('0501734000','0501734014','Calagbangan'),('0501734000','0501734015','Calampinay'),
        ('0501734000','0501734016','Carayrayan'),('0501734000','0501734017','Cotmo'),('0501734000','0501734018','Gabi'),
        ('0501734000','0501734019','Gaongan'),('0501734000','0501734020','Impig'),('0501734000','0501734021','Lipilip'),
        ('0501734000','0501734022','Lubigan Jr.'),('0501734000','0501734023','Lubigan Sr.'),('0501734000','0501734024','Malaguico'),
        ('0501734000','0501734025','Malubago'),('0501734000','0501734026','Manangle'),('0501734000','0501734027','Mangga'),
        ('0501734000','0501734028','Mangapo'),('0501734000','0501734029','Manlubang'),('0501734000','0501734030','Mantila'),
        ('0501734000','0501734031','North Centro'),('0501734000','0501734032','North Villazar'),('0501734000','0501734034','Sagrada Familia'),
        ('0501734000','0501734035','Salanda'),('0501734000','0501734036','Salvacion'),('0501734000','0501734037','San Isidro'),
        ('0501734000','0501734038','San Vicente'),('0501734000','0501734039','Serranzana'),('0501734000','0501734040','South Centro'),
        ('0501734000','0501734041','South Villazar'),('0501734000','0501734042','Taisan'),('0501734000','0501734043','Tara'),
        ('0501734000','0501734044','Tible'),('0501734000','0501734045','Tula-tula'),('0501734000','0501734046','Vigaan'),
        ('0501734000','0501734048','Yabo'),
        ('0501719000','0501719001','Alleomar'),('0501719000','0501719003','Bagangan Sr.'),('0501719000','0501719004','Bagong Sikat'),
        ('0501719000','0501719005','Bel-Cruz'),('0501719000','0501719006','Bangon'),('0501719000','0501719007','Barrera Jr.'),
        ('0501719000','0501719008','Barrera Sr.'),('0501719000','0501719009','Belwang'),('0501719000','0501719010','Buenasuerte'),
        ('0501719000','0501719011','Bulawan Jr.'),('0501719000','0501719012','Bulawan Sr.'),('0501719000','0501719013','Cabutagan'),
        ('0501719000','0501719014','Kaibigan'),('0501719000','0501719015','Casay'),('0501719000','0501719016','Colacling'),
        ('0501719000','0501719017','Cristo Rey'),('0501719000','0501719018','Del Carmen'),('0501719000','0501719019','Haguimit'),
        ('0501719000','0501719020','Haluban'),('0501719000','0501719021','La Purisima'),('0501719000','0501719022','Lourdes'),
        ('0501719000','0501719024','Mangcawayan'),('0501719000','0501719025','Napolidan'),('0501719000','0501719027','Poblacion'),
        ('0501719000','0501719028','Polantuna'),('0501719000','0501719029','Sagrada'),('0501719000','0501719030','Salvacion'),
        ('0501719000','0501719031','San Isidro'),('0501719000','0501719032','San Jose'),('0501719000','0501719033','San Pedro'),
        ('0501719000','0501719035','San Rafael Norte'),('0501719000','0501719036','San Rafael Sur'),('0501719000','0501719037','San Ramon'),
        ('0501719000','0501719038','San Vicente'),('0501719000','0501719039','Sooc'),('0501719000','0501719040','Tanawan'),
        ('0501719000','0501719041','Tible'),('0501719000','0501719042','Tapi'),
        ('0501718000','0501718001','Aslong'),('0501718000','0501718002','Awayan'),('0501718000','0501718003','Bagacay'),
        ('0501718000','0501718004','Bagadion'),('0501718000','0501718005','Bagamelon'),('0501718000','0501718006','Bagumbayan'),
        ('0501718000','0501718007','Bahao'),('0501718000','0501718008','Bahay'),('0501718000','0501718009','Beguito Nuevo'),
        ('0501718000','0501718010','Beguito Viejo'),('0501718000','0501718012','Begajo Norte'),('0501718000','0501718013','Begajo Sur'),
        ('0501718000','0501718014','Bikal'),('0501718000','0501718015','Busak'),('0501718000','0501718016','Caima'),
        ('0501718000','0501718017','Calabnigan'),('0501718000','0501718018','Camambugan'),('0501718000','0501718019','Cambalidio'),
        ('0501718000','0501718020','Candami'),('0501718000','0501718021','Candato'),('0501718000','0501718022','Cawayan'),
        ('0501718000','0501718023','Concepcion'),('0501718000','0501718024','Cuyapi'),('0501718000','0501718025','Danawan'),
        ('0501718000','0501718026','Duang Niog'),('0501718000','0501718027','Handong'),('0501718000','0501718028','Ibid'),
        ('0501718000','0501718029','Inalahan'),('0501718000','0501718030','Labao'),('0501718000','0501718031','Libod I'),
        ('0501718000','0501718032','Libod II'),('0501718000','0501718033','Loba-loba'),('0501718000','0501718035','Mabini'),
        ('0501718000','0501718036','Malansad Nuevo'),('0501718000','0501718037','Malansad Viejo'),('0501718000','0501718038','Malbogon'),
        ('0501718000','0501718039','Malinao'),('0501718000','0501718040','Mambalite'),('0501718000','0501718041','Mambayawas'),
        ('0501718000','0501718042','Mambulo Nuevo'),('0501718000','0501718043','Mambulo Viejo'),('0501718000','0501718044','Mancawayan'),
        ('0501718000','0501718045','Mandacanan'),('0501718000','0501718046','Mantalisay'),('0501718000','0501718047','Padlos'),
        ('0501718000','0501718048','Pag-Oring Nuevo'),('0501718000','0501718049','Pag-Oring Viejo'),('0501718000','0501718050','Palangon'),
        ('0501718000','0501718051','Palong'),('0501718000','0501718052','Patag'),('0501718000','0501718053','Planza'),
        ('0501718000','0501718054','Poblacion'),('0501718000','0501718055','Potot'),('0501718000','0501718056','Puro-Batia'),
        ('0501718000','0501718057','Rongos'),('0501718000','0501718058','Salvacion'),('0501718000','0501718060','San Isidro'),
        ('0501718000','0501718061','San Juan'),('0501718000','0501718062','San Pablo'),('0501718000','0501718063','San Vicente'),
        ('0501718000','0501718064','Sibujo'),('0501718000','0501718065','Sigamot'),('0501718000','0501718066','Station-Church Site'),
        ('0501718000','0501718067','Taban-Fundado'),('0501718000','0501718068','Tampuhan'),('0501718000','0501718069','Tanag'),
        ('0501718000','0501718070','Tarum'),('0501718000','0501718071','Tinalmud Nuevo'),('0501718000','0501718072','Tinalmud Viejo'),
        ('0501718000','0501718073','Tinangkihan'),('0501718000','0501718074','Udoc'),('0501718000','0501718075','Umalo'),
        ('0501718000','0501718076','Uson'),('0501718000','0501718077','Villasocorro'),('0501718000','0501718078','Villadima')
      ) as barangays(city_municipality_code, barangay_code, barangay_name)
     where barangays.city_municipality_code = v_city_municipality_code
       and barangays.barangay_code = v_barangay_code
       and barangays.barangay_name = v_barangay_name
  ) then
    raise exception 'The barangay code and name do not match the selected municipality.' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.validate_customer_delivery_address(jsonb) from public, anon, authenticated;
grant execute on function public.validate_customer_delivery_address(jsonb) to service_role;

-- Preserve the existing order-submission implementation while replacing only its
-- Sipocot-only validation and delivery insert with PSGC-backed validation/storage.
do $do$
declare
  v_definition text;
  v_old_fragments text[];
  v_new_fragments text[];
  v_fragment_names text[] := ARRAY['hash block', 'delivery insert'];
  v_fragment_index integer;
  v_character_index integer;
  v_scan_position integer;
  v_match_position integer;
  v_first_match_position integer;
  v_match_count integer;
  v_original_start integer;
  v_original_end integer;
  v_pending_space_position integer;
  v_original_positions integer[];
  v_normalized_definition text;
  v_normalized_fragment text;
  v_character text;
  v_pending_space boolean;
  v_old_hash_declaration text := $hashdecl$  v_request_hash text;$hashdecl$;
  v_new_hash_declaration text := $hashdecl$  v_legacy_request_hash text;
  v_request_hash text;$hashdecl$;
  v_old_hash text := $hash$  v_request_hash := md5(jsonb_build_object(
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
  )::text);$hash$;
  v_new_hash text := $hash$  v_legacy_request_hash := md5(jsonb_build_object(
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
      'recipientContact', p_request->'deliveryAddress'->>'recipientContact',
      'label', p_request->'deliveryAddress'->>'label',
      'landmark', p_request->'deliveryAddress'->>'landmark'
    ) else null end
  )::text);$hash$;
  v_old_duplicate_check text := $duplicate$  if v_existing.client_submission_hash is distinct from v_request_hash then raise exception 'This submission key is already associated with a different order request.' using errcode = '23505'; end if;$duplicate$;
  v_new_duplicate_check text := $duplicate$  if v_existing.client_submission_hash is distinct from v_request_hash
       and not (
         v_order_type = 'Delivery'
         and coalesce(trim(p_request->'deliveryAddress'->>'label'), '') = ''
         and coalesce(trim(p_request->'deliveryAddress'->>'landmark'), '') = ''
         and v_existing.client_submission_hash = v_legacy_request_hash
       ) then
      raise exception 'This submission key is already associated with a different order request.' using errcode = '23505';
    end if;$duplicate$;
  v_old_address text := $address$    v_address := concat_ws(', ', p_request->'deliveryAddress'->>'houseNumber', p_request->'deliveryAddress'->>'street', p_request->'deliveryAddress'->>'subdivision', p_request->'deliveryAddress'->>'barangay', p_request->'deliveryAddress'->>'city', p_request->'deliveryAddress'->>'province', p_request->'deliveryAddress'->>'region', p_request->'deliveryAddress'->>'postalCode');$address$;
  v_new_address text := $address$    v_address := concat_ws(', ', p_request->'deliveryAddress'->>'label', p_request->'deliveryAddress'->>'houseNumber', p_request->'deliveryAddress'->>'street', p_request->'deliveryAddress'->>'subdivision', p_request->'deliveryAddress'->>'landmark', p_request->'deliveryAddress'->>'barangay', p_request->'deliveryAddress'->>'city', p_request->'deliveryAddress'->>'province', p_request->'deliveryAddress'->>'region', p_request->'deliveryAddress'->>'postalCode');$address$;
  v_old_check text := $check$  if v_order_type = 'Delivery' and (lower(trim(coalesce(p_request->'deliveryAddress'->>'province', ''))) <> 'camarines sur' or lower(trim(coalesce(p_request->'deliveryAddress'->>'city', ''))) <> 'sipocot') then raise exception 'Delivery is limited to Sipocot, Camarines Sur.' using errcode = '22023'; end if;$check$;
  v_new_check text := $check$  if v_order_type = 'Delivery' then perform public.validate_customer_delivery_address(p_request->'deliveryAddress'); end if;$check$;
  v_old_insert text := $insert$    insert into public.delivery (order_id, address, recipient_name, recipient_contact, delivery_fee, delivery_status)
    values (v_order_id, v_address, p_request->'deliveryAddress'->>'recipientName', p_request->'deliveryAddress'->>'recipientContact', v_delivery_fee, 'Pending');$insert$;
  v_new_insert text := $insert$    insert into public.delivery (order_id, address, recipient_name, recipient_contact, delivery_fee, delivery_status, region_code, province_code, city_municipality_code, barangay_code, address_details)
    values (v_order_id, v_address, p_request->'deliveryAddress'->>'recipientName', p_request->'deliveryAddress'->>'recipientContact', v_delivery_fee, 'Pending', p_request->'deliveryAddress'->>'regionCode', p_request->'deliveryAddress'->>'provinceCode', p_request->'deliveryAddress'->>'cityCode', p_request->'deliveryAddress'->>'barangayCode', jsonb_build_object('label', p_request->'deliveryAddress'->>'label', 'houseNumber', p_request->'deliveryAddress'->>'houseNumber', 'street', p_request->'deliveryAddress'->>'street', 'subdivision', p_request->'deliveryAddress'->>'subdivision', 'landmark', p_request->'deliveryAddress'->>'landmark', 'barangay', p_request->'deliveryAddress'->>'barangay', 'barangayCode', p_request->'deliveryAddress'->>'barangayCode', 'city', p_request->'deliveryAddress'->>'city', 'cityCode', p_request->'deliveryAddress'->>'cityCode', 'province', p_request->'deliveryAddress'->>'province', 'provinceCode', p_request->'deliveryAddress'->>'provinceCode', 'region', p_request->'deliveryAddress'->>'region', 'regionCode', p_request->'deliveryAddress'->>'regionCode', 'postalCode', p_request->'deliveryAddress'->>'postalCode'));$insert$;
begin
  select pg_get_functiondef('public.submit_customer_order(uuid,jsonb)'::regprocedure) into v_definition;
  if (length(v_definition) - length(replace(v_definition, v_old_hash_declaration, ''))) / length(v_old_hash_declaration) <> 1
     or (length(v_definition) - length(replace(v_definition, v_old_duplicate_check, ''))) / length(v_old_duplicate_check) <> 2
     or (length(v_definition) - length(replace(v_definition, v_old_address, ''))) / length(v_old_address) <> 1
     or (length(v_definition) - length(replace(v_definition, v_old_check, ''))) / length(v_old_check) <> 1 then
    raise exception 'submit_customer_order does not match the expected baseline definition; review before applying this migration.';
  end if;

  v_old_fragments := ARRAY[v_old_hash, v_old_insert];
  v_new_fragments := ARRAY[v_new_hash, v_new_insert];
  for v_fragment_index in 1..array_length(v_old_fragments, 1) loop
    v_normalized_definition := '';
    v_original_positions := ARRAY[]::integer[];
    v_pending_space := false;
    v_pending_space_position := null;

    for v_character_index in 1..length(v_definition) loop
      v_character := substr(v_definition, v_character_index, 1);
      if v_character ~ '[[:space:]]' then
        if v_normalized_definition <> '' then
          v_pending_space := true;
          if v_pending_space_position is null then
            v_pending_space_position := v_character_index;
          end if;
        end if;
      else
        if v_pending_space then
          v_normalized_definition := v_normalized_definition || ' ';
          v_original_positions := array_append(v_original_positions, v_pending_space_position);
          v_pending_space := false;
          v_pending_space_position := null;
        end if;
        v_normalized_definition := v_normalized_definition || v_character;
        v_original_positions := array_append(v_original_positions, v_character_index);
      end if;
    end loop;

    v_normalized_fragment := btrim(regexp_replace(v_old_fragments[v_fragment_index], '[[:space:]]+', ' ', 'g'));
    v_match_count := 0;
    v_scan_position := 1;
    v_first_match_position := null;
    loop
      v_match_position := strpos(substr(v_normalized_definition, v_scan_position), v_normalized_fragment);
      exit when v_match_position = 0;
      v_match_position := v_scan_position + v_match_position - 1;
      v_match_count := v_match_count + 1;
      if v_first_match_position is null then
        v_first_match_position := v_match_position;
      end if;
      v_scan_position := v_match_position + 1;
    end loop;

    if v_match_count <> 1 then
      raise exception 'submit_customer_order normalized % match count was %, expected exactly one.', v_fragment_names[v_fragment_index], v_match_count;
    end if;

    v_original_start := v_original_positions[v_first_match_position];
    v_original_end := v_original_positions[v_first_match_position + length(v_normalized_fragment) - 1];
    v_definition := substr(v_definition, 1, v_original_start - 1)
      || ltrim(v_new_fragments[v_fragment_index])
      || substr(v_definition, v_original_end + 1);
  end loop;

  v_definition := replace(v_definition, v_old_hash_declaration, v_new_hash_declaration);
  v_definition := replace(v_definition, v_old_duplicate_check, v_new_duplicate_check);
  v_definition := replace(v_definition, v_old_address, v_new_address);
  v_definition := replace(v_definition, v_old_check, v_new_check);
  execute v_definition;
end;
$do$;

do $do$
declare
  v_definition text;
  v_old_address text := $address$'deliveryAddress', case when d.delivery_id is null then null else jsonb_build_object('label', 'Delivery', 'formatted', d.address, 'street', d.address, 'recipientName', d.recipient_name, 'recipientContact', d.recipient_contact) end, 'deliveryStatus', d.delivery_status$address$;
  v_new_address text := $address$'deliveryAddress', case when d.delivery_id is null then null else jsonb_build_object('label', 'Delivery', 'formatted', d.address, 'street', d.address, 'recipientName', d.recipient_name, 'recipientContact', d.recipient_contact, 'regionCode', d.region_code, 'provinceCode', d.province_code, 'cityCode', d.city_municipality_code, 'barangayCode', d.barangay_code, 'region', 'Region V (Bicol Region)', 'province', 'Camarines Sur', 'city', case d.city_municipality_code when '0501734000' then 'Sipocot' when '0501719000' then 'Lupi' when '0501718000' then 'Libmanan' else null end, 'addressDetails', d.address_details) end, 'deliveryStatus', d.delivery_status$address$;
  v_signature regprocedure;
begin
  foreach v_signature in array ARRAY[
    'public.list_customer_orders(uuid)'::regprocedure,
    'public.list_employee_orders(uuid)'::regprocedure
  ] loop
    select pg_get_functiondef(v_signature) into v_definition;
    if (length(v_definition) - length(replace(v_definition, v_old_address, ''))) / length(v_old_address) <> 1 then
      raise exception 'Order-list function % does not match the expected address projection; review before applying this migration.', v_signature;
    end if;
    v_definition := replace(v_definition, v_old_address, v_new_address);
    execute v_definition;
  end loop;
end;
$do$;



DO $$
DECLARE
  v_expected text[] := ARRAY[
    'region_code:text',
    'province_code:text',
    'city_municipality_code:text',
    'barangay_code:text',
    'address_details:jsonb'
  ];
  v_item text;
  v_name text;
  v_type regtype;
  v_function regprocedure;
  v_signature text;
  v_function_name text;
  v_proc pg_proc%ROWTYPE;
  v_setting text;
BEGIN
  FOREACH v_item IN ARRAY v_expected LOOP
    v_name := split_part(v_item, ':', 1);
    v_type := split_part(v_item, ':', 2)::regtype;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE n.nspname = 'public'
        AND c.relname = 'delivery'
        AND a.attname = v_name
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND a.atttypid = v_type
        AND NOT a.attnotnull
        AND d.oid IS NULL
        AND a.attidentity = ''
        AND a.attgenerated = ''
    ) THEN
      RAISE EXCEPTION 'Postcondition failed for public.delivery.%', v_name;
    END IF;
  END LOOP;

  -- CREATE OR REPLACE preserves an existing owner; a newly created function
  -- is owned by the migration execution role. The migration file does not
  -- establish that role, so the validator owner is intentionally unverified.
  v_signature := 'public.validate_customer_delivery_address(jsonb)';
  v_function := to_regprocedure(v_signature);
  IF v_function IS NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = 'validate_customer_delivery_address'
    ) THEN
      RAISE EXCEPTION 'Validator function is missing: %', v_signature;
    END IF;
    RAISE EXCEPTION 'Validator has an incorrect signature: %', v_signature;
  END IF;

  SELECT p.* INTO v_proc
  FROM pg_proc p
  WHERE p.oid = v_function::oid;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Validator function is missing: %', v_signature;
  END IF;
  IF v_proc.prorettype <> 'void'::regtype THEN
    RAISE EXCEPTION 'Validator has an incorrect return type: %', v_signature;
  END IF;
  IF NOT v_proc.prosecdef THEN
    RAISE EXCEPTION 'Validator SECURITY DEFINER postcondition failed';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM unnest(coalesce(v_proc.proconfig, ARRAY[]::text[])) AS config(setting)
    WHERE split_part(config.setting, '=', 1) = 'search_path'
      AND replace(config.setting, 'search_path=', '') IN ('', '""')
  ) THEN
    RAISE EXCEPTION 'Validator empty search_path postcondition failed';
  END IF;

  IF has_function_privilege('anon', 'public.validate_customer_delivery_address(jsonb)'::regprocedure, 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.validate_customer_delivery_address(jsonb)'::regprocedure, 'EXECUTE')
     OR EXISTS (
       SELECT 1
       FROM aclexplode(coalesce(v_proc.proacl, acldefault('f', v_proc.proowner))) acl
       WHERE acl.grantee = 0
         AND acl.privilege_type = 'EXECUTE'
     )
     OR NOT has_function_privilege('service_role', 'public.validate_customer_delivery_address(jsonb)'::regprocedure, 'EXECUTE') THEN
    RAISE EXCEPTION 'Validator EXECUTE grant postcondition failed';
  END IF;

  FOREACH v_signature IN ARRAY ARRAY[
    'public.submit_customer_order(uuid,jsonb)',
    'public.list_customer_orders(uuid)',
    'public.list_employee_orders(uuid)'
  ] LOOP
    v_function := to_regprocedure(v_signature);
    v_function_name := split_part(split_part(v_signature, '(', 1), '.', 2);
    IF v_function IS NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = v_function_name
      ) THEN
        RAISE EXCEPTION 'RPC function is missing: %', v_signature;
      END IF;
      RAISE EXCEPTION 'RPC has an incorrect signature: %', v_signature;
    END IF;

    SELECT p.* INTO v_proc
    FROM pg_proc p
    WHERE p.oid = v_function::oid;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'RPC function is missing: %', v_signature;
    END IF;
    IF v_proc.prorettype <> 'jsonb'::regtype THEN
      RAISE EXCEPTION 'RPC has an incorrect return type: %', v_signature;
    END IF;
    IF pg_get_userbyid(v_proc.proowner) <> 'postgres' THEN
      RAISE EXCEPTION 'RPC has an incorrect owner: %', v_signature;
    END IF;
    IF NOT v_proc.prosecdef THEN
      RAISE EXCEPTION 'RPC SECURITY DEFINER postcondition failed for %', v_signature;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM unnest(coalesce(v_proc.proconfig, ARRAY[]::text[])) AS config(setting)
      WHERE split_part(config.setting, '=', 1) = 'search_path'
        AND replace(config.setting, 'search_path=', '') IN ('', '""')
    ) THEN
      RAISE EXCEPTION 'RPC empty search_path postcondition failed for %', v_function;
    END IF;

    IF has_function_privilege('anon', v_function, 'EXECUTE')
       OR has_function_privilege('authenticated', v_function, 'EXECUTE')
       OR EXISTS (
         SELECT 1
         FROM aclexplode(coalesce(v_proc.proacl, acldefault('f', v_proc.proowner))) acl
         WHERE acl.grantee = 0
           AND acl.privilege_type = 'EXECUTE'
       )
       OR NOT has_function_privilege('service_role', v_function, 'EXECUTE') THEN
      RAISE EXCEPTION 'RPC EXECUTE grant postcondition failed for %', v_function;
    END IF;
  END LOOP;
END;
$$;

ROLLBACK;
