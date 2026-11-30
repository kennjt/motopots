-- Employee payment-history retrieval. Review and deploy manually; do not run from the app.

create or replace function public.list_employee_payment_history(
  p_auth_user_id uuid,
  p_order_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payments jsonb;
begin
  if p_auth_user_id is null or p_order_id is null then
    raise exception 'Authentication and order are required.' using errcode = '42501';
  end if;

  if not exists (
    select 1
      from public.employee e
      join public.role r on r.role_id = e.role_id
     where e.auth_user_id = p_auth_user_id
       and lower(e.status) = 'active'
       and r.role_name in ('Owner', 'Staff')
  ) then
    raise exception 'You are not authorized to view payment history.' using errcode = '42501';
  end if;

  if not exists (
    select 1
      from public.orders o
     where o.order_id = p_order_id
  ) then
    raise exception 'The order could not be found.' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(payment_row order by sort_created_at, sort_payment_id), '[]'::jsonb)
    into v_payments
    from (
      select jsonb_build_object(
        'paymentId', p.payment_id,
        'paymentMethod', p.payment_method,
        'paymentStatus', p.payment_status,
        'paymentReference', p.reference_no,
        'amount', p.amount,
        'createdAt', p.created_at,
        'paidAt', p.paid_at,
        'receivedBy', p.received_by
      ) as payment_row,
      p.created_at as sort_created_at,
      p.payment_id as sort_payment_id
        from public.payment p
       where p.order_id = p_order_id
    ) payments;

  return v_payments;
end;
$$;

revoke all on function public.list_employee_payment_history(uuid, uuid) from public, anon, authenticated;
grant execute on function public.list_employee_payment_history(uuid, uuid) to service_role;
