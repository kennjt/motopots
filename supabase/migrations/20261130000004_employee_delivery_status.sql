-- Employee delivery-status management. Review and deploy manually; do not run from the app.

create table if not exists public.delivery_status_history (
  delivery_status_history_id uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.delivery(delivery_id) on delete cascade,
  previous_status text not null,
  next_status text not null,
  changed_by uuid not null references public.employee(employee_id),
  changed_at timestamptz not null default now()
);

alter table public.delivery_status_history enable row level security;
revoke all on table public.delivery_status_history from public, anon, authenticated;

create or replace function public.set_employee_delivery_status(
  p_auth_user_id uuid,
  p_order_id uuid,
  p_delivery_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee_id uuid;
  v_delivery_id uuid;
  v_current_status text;
begin
  if p_auth_user_id is null or p_order_id is null or p_delivery_status is null then
    raise exception 'Authentication, order, and delivery status are required.' using errcode = '22023';
  end if;

  select e.employee_id
    into v_employee_id
    from public.employee e
    join public.role r on r.role_id = e.role_id
   where e.auth_user_id = p_auth_user_id
     and lower(e.status) = 'active'
     and r.role_name in ('Owner', 'Staff');
  if v_employee_id is null then
    raise exception 'You are not authorized to update delivery status.' using errcode = '42501';
  end if;

  if p_delivery_status not in ('Pending', 'Preparing', 'Ready for Delivery', 'Out for Delivery', 'Delivered') then
    raise exception 'The delivery status is invalid.' using errcode = '22023';
  end if;

  select d.delivery_id, d.delivery_status
    into v_delivery_id, v_current_status
    from public.delivery d
   where d.order_id = p_order_id
   for update;
  if not found then
    raise exception 'The delivery record could not be found.' using errcode = 'P0002';
  end if;

  if not (
    (v_current_status = 'Pending' and p_delivery_status = 'Preparing')
    or (v_current_status = 'Preparing' and p_delivery_status = 'Ready for Delivery')
    or (v_current_status = 'Ready for Delivery' and p_delivery_status = 'Out for Delivery')
    or (v_current_status = 'Out for Delivery' and p_delivery_status = 'Delivered')
  ) then
    raise exception 'That delivery status transition is not allowed.' using errcode = '55000';
  end if;

  update public.delivery
     set delivery_status = p_delivery_status
   where delivery_id = v_delivery_id;

  insert into public.delivery_status_history (
    delivery_id,
    previous_status,
    next_status,
    changed_by
  ) values (
    v_delivery_id,
    v_current_status,
    p_delivery_status,
    v_employee_id
  );

  return jsonb_build_object(
    'orderId', p_order_id,
    'deliveryId', v_delivery_id,
    'deliveryStatus', p_delivery_status
  );
end;
$$;

revoke all on function public.set_employee_delivery_status(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_employee_delivery_status(uuid, uuid, text) to service_role;
