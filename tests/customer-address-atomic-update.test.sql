-- Local-only SQL assertions for update_customer_delivery_address_atomic().
-- Do not run against production. Requires a disposable database with the
-- customer table, the migration-installed RPC, and these psql variables:
--   customer_id, auth_user_id

begin;

do $test$
declare
  original_address text;
  updated_address text := '{"houseNumber":"12","street":"Atomic Test Street"}';
  result boolean;
begin
  select c.delivery_address
    into original_address
    from public.customer c
   where c.customer_id = :'customer_id'::uuid
     and c.auth_user_id = :'auth_user_id'::uuid;

  if not found then
    raise exception 'The supplied local customer fixture was not found.';
  end if;

  result := public.update_customer_delivery_address_atomic(
    :'customer_id'::uuid,
    :'auth_user_id'::uuid,
    original_address,
    updated_address
  );
  if result is not true then
    raise exception 'A matching expected value did not permit the update.';
  end if;

  result := public.update_customer_delivery_address_atomic(
    :'customer_id'::uuid,
    :'auth_user_id'::uuid,
    original_address,
    '{"houseNumber":"13","street":"Stale Test Street"}'
  );
  if result is not false then
    raise exception 'A stale expected value was incorrectly accepted.';
  end if;

  update public.customer
     set delivery_address = null
   where customer_id = :'customer_id'::uuid
     and auth_user_id = :'auth_user_id'::uuid;

  result := public.update_customer_delivery_address_atomic(
    :'customer_id'::uuid,
    :'auth_user_id'::uuid,
    null,
    updated_address
  );
  if result is not true then
    raise exception 'A null previous value was not compared correctly.';
  end if;

  update public.customer
     set delivery_address = original_address
   where customer_id = :'customer_id'::uuid
     and auth_user_id = :'auth_user_id'::uuid;
end
$test$;

rollback;

-- Concurrency assertion: run the following RPC calls from two separate local
-- sessions using the same expected value. Exactly one must return true; the
-- other must return false after waiting for the row lock. The Edge Function
-- validates before calling this RPC, so invalid addresses must never reach it.
