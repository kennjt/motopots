-- Persistent staff notifications created as part of successful customer order submission.

create table if not exists public.staff_notification (
  notification_id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(order_id) on delete cascade,
  notification_kind text not null default 'new_order',
  order_no text not null,
  order_type text not null,
  customer_name text,
  created_at timestamptz not null default now(),
  constraint staff_notification_kind_check check (notification_kind = 'new_order'),
  constraint staff_notification_order_kind_key unique (order_id, notification_kind)
);

create index if not exists staff_notification_created_at_idx
  on public.staff_notification (created_at desc);

create table if not exists public.staff_notification_read (
  notification_id uuid not null references public.staff_notification(notification_id) on delete cascade,
  auth_user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, auth_user_id)
);

create index if not exists staff_notification_read_user_idx
  on public.staff_notification_read (auth_user_id, read_at desc);

alter table public.staff_notification enable row level security;
alter table public.staff_notification_read enable row level security;

revoke all on table public.staff_notification from public, anon, authenticated;
revoke all on table public.staff_notification_read from public, anon, authenticated;
grant select on table public.staff_notification to authenticated;
grant select, insert on table public.staff_notification_read to authenticated;

drop policy if exists "Active staff can view order notifications" on public.staff_notification;
create policy "Active staff can view order notifications"
  on public.staff_notification for select to authenticated
  using (
    exists (
      select 1
        from public.employee e
        join public.role r on r.role_id = e.role_id
       where e.auth_user_id = (select auth.uid())
         and lower(e.status) = 'active'
         and r.role_name in ('Owner', 'Staff')
    )
  );

drop policy if exists "Active staff can view own notification reads" on public.staff_notification_read;
create policy "Active staff can view own notification reads"
  on public.staff_notification_read for select to authenticated
  using (
    auth_user_id = (select auth.uid())
    and exists (
      select 1
        from public.employee e
        join public.role r on r.role_id = e.role_id
       where e.auth_user_id = (select auth.uid())
         and lower(e.status) = 'active'
         and r.role_name in ('Owner', 'Staff')
    )
  );

drop policy if exists "Active staff can mark notifications read" on public.staff_notification_read;
create policy "Active staff can mark notifications read"
  on public.staff_notification_read for insert to authenticated
  with check (
    auth_user_id = (select auth.uid())
    and exists (
      select 1
        from public.employee e
        join public.role r on r.role_id = e.role_id
       where e.auth_user_id = (select auth.uid())
         and lower(e.status) = 'active'
         and r.role_name in ('Owner', 'Staff')
    )
    and exists (
      select 1
        from public.staff_notification n
       where n.notification_id = staff_notification_read.notification_id
    )
  );

alter table public.staff_notification replica identity full;
do $$
begin
  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'staff_notification'
  ) then
    alter publication supabase_realtime add table public.staff_notification;
  end if;
end;
$$;

-- Extend the current inventory-reserving wrapper without replacing the validated
-- order/pricing implementation underneath it.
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

    insert into public.staff_notification (
      order_id, notification_kind, order_no, order_type, customer_name
    )
    select o.order_id, 'new_order', o.order_no, o.order_type, c.name
      from public.orders o
      join public.customer c on c.customer_id = o.customer_id
     where o.order_id = v_order_id
    on conflict (order_id, notification_kind) do nothing;
  end if;
  return v_result;
end;
$$;

revoke all on function public.submit_customer_order(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.submit_customer_order(uuid, jsonb) to service_role;
