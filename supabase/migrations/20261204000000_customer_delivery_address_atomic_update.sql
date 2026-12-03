-- Review and deploy manually; this migration is intentionally not executed by Codex.
-- Atomically updates one authenticated customer's serialized delivery address only
-- when the stored value still matches the caller's expected previous value.

create or replace function public.update_customer_delivery_address_atomic(
  p_customer_id uuid,
  p_auth_user_id uuid,
  p_expected_delivery_address text,
  p_delivery_address text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_updated_rows integer;
begin
  if p_customer_id is null
     or p_auth_user_id is null
     or p_delivery_address is null then
    return false;
  end if;

  update public.customer
     set delivery_address = p_delivery_address
   where customer_id = p_customer_id
     and auth_user_id = p_auth_user_id
     and delivery_address is not distinct from p_expected_delivery_address;

  get diagnostics v_updated_rows = row_count;
  return v_updated_rows = 1;
end;
$$;

revoke all on function public.update_customer_delivery_address_atomic(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.update_customer_delivery_address_atomic(uuid, uuid, text, text)
  to service_role;
