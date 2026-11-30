-- Two-session local-only concurrency procedures. Do not run against production.
-- These are complete manual commands, not a single-session test script.
-- Load baseline.sql and fixtures.sql first.

-- Required variables in both sessions:
-- owner_auth_id, staff_auth_id
-- Example connection setup, run separately in two terminals:
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -v owner_auth_id="<owner-uuid>" -v staff_auth_id="<staff-uuid>"

-- ============================================================================
-- SCENARIO 1: fee confirmation commits, then status update proceeds.
-- ============================================================================

-- SESSION A: paste these statements and leave the transaction open.
\set ON_ERROR_STOP on
set role service_role;
begin;
select public.set_order_delivery_fee(
  :'owner_auth_id'::uuid,
  '00000000-0000-0000-0000-000000000012'::uuid,
  0::numeric
);
-- Do not issue COMMIT yet. The order row lock remains held by this session.

-- SESSION B: paste these statements in the second terminal while Session A is open.
\set ON_ERROR_STOP on
set role service_role;
set statement_timeout = '5000ms';
begin;
select public.set_employee_delivery_status(
  :'staff_auth_id'::uuid,
  '00000000-0000-0000-0000-000000000012'::uuid,
  'Preparing'
);
-- This statement must remain blocked while Session A is open. Observe the
-- blocked session with pg_stat_activity/pg_locks only if desired. Do not query
-- production. Return to Session A and issue COMMIT;

-- SESSION A: commit explicitly, releasing the order and delivery locks.
commit;

-- SESSION B: after the blocked call returns, assert all committed state.
select o.delivery_fee, o.total_amount, o.delivery_fee_confirmed,
       d.delivery_fee, d.delivery_status, p.amount, p.payment_status
  from public.orders o
  join public.delivery d on d.order_id = o.order_id
  join public.payment p on p.order_id = o.order_id
 where o.order_id = '00000000-0000-0000-0000-000000000012'
   and p.payment_id = '40000000-0000-0000-0000-000000000012';
do $$
begin
  if not exists (
    select 1
      from public.orders o
      join public.delivery d on d.order_id = o.order_id
      join public.payment p on p.order_id = o.order_id
     where o.order_id = '00000000-0000-0000-0000-000000000012'
       and o.delivery_fee = 0
       and o.total_amount = 220
       and o.delivery_fee_confirmed is true
       and d.delivery_fee = 0
       and d.delivery_status = 'Preparing'
       and p.payment_id = '40000000-0000-0000-0000-000000000012'
       and p.amount = 220
       and p.payment_status = 'Unpaid'
  ) then
    raise exception 'concurrency scenario 1 final-state assertion failed';
  end if;
end;
$$;
rollback;

-- ============================================================================
-- SCENARIO 2: competing fee confirmations.
-- ============================================================================

-- Reset only the disposable fixtures before this scenario:
-- psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 \
--   -v owner_auth_id="<owner-uuid>" -v staff_auth_id="<staff-uuid>" \
--   -v inactive_auth_id="<inactive-uuid>" -v unauthorized_auth_id="<unauthorized-uuid>" \
--   -f tests/local-delivery-fee-baseline/fixtures.sql

-- SESSION A: paste and leave open.
\set ON_ERROR_STOP on
set role service_role;
begin;
select public.set_order_delivery_fee(
  :'owner_auth_id'::uuid,
  '00000000-0000-0000-0000-000000000012'::uuid,
  0::numeric
);
-- Keep this transaction open until Session B is waiting.

-- SESSION B: paste while Session A is open. It must block, then receive 55000
-- after Session A commits because delivery_fee_confirmed is already true.
\set ON_ERROR_STOP on
set role service_role;
set statement_timeout = '5000ms';
begin;
do $$
declare
  code text;
  raised boolean := false;
begin
  begin
    perform public.set_order_delivery_fee(
      :'staff_auth_id'::uuid,
      '00000000-0000-0000-0000-000000000012'::uuid,
      25::numeric
    );
  exception when others then
    get stacked diagnostics code = returned_sqlstate;
    if code <> '55000' then
      raise exception 'unexpected competing-fee SQLSTATE: %', code;
    end if;
    raised := true;
  end;
  if not raised then
    raise exception 'competing fee confirmation unexpectedly succeeded';
  end if;
end;
$$;

-- SESSION A: issue this only after Session B is visibly blocked, then commit.
commit;

-- SESSION B: assert that only Session A's fee and placeholder amount persisted.
select o.delivery_fee, o.total_amount, o.delivery_fee_confirmed,
       d.delivery_fee, p.amount, p.payment_status
  from public.orders o
  join public.delivery d on d.order_id = o.order_id
  join public.payment p on p.order_id = o.order_id
 where o.order_id = '00000000-0000-0000-0000-000000000012'
   and p.payment_id = '40000000-0000-0000-0000-000000000012';
do $$
begin
  if not exists (
    select 1
      from public.orders o
      join public.delivery d on d.order_id = o.order_id
      join public.payment p on p.order_id = o.order_id
     where o.order_id = '00000000-0000-0000-0000-000000000012'
       and o.delivery_fee = 0
       and o.total_amount = 220
       and o.delivery_fee_confirmed is true
       and d.delivery_fee = 0
       and p.payment_id = '40000000-0000-0000-0000-000000000012'
       and p.amount = 220
       and p.payment_status = 'Unpaid'
  ) then
    raise exception 'concurrency scenario 2 final-state assertion failed';
  end if;
end;
$$;
rollback;
