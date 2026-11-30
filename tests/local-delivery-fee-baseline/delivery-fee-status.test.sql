-- psql-compatible SQL integration assertions. Local-only; do not run in production.
-- Requires fixtures.sql to have been loaded first.

\set ON_ERROR_STOP on
\if :{?owner_auth_id}
\else
  \error 'owner_auth_id is required'
\endif
\if :{?staff_auth_id}
\else
  \error 'staff_auth_id is required'
\endif
\if :{?inactive_auth_id}
\else
  \error 'inactive_auth_id is required'
\endif
\if :{?unauthorized_auth_id}
\else
  \error 'unauthorized_auth_id is required'
\endif

begin;
set local role service_role;

do $$
declare
  result jsonb;
  raised boolean;
  code text;
  order_subtotal numeric;
  order_fee numeric;
  order_total numeric;
  fee_confirmed boolean;
  delivery_fee_value numeric;
  payment_amount numeric;
  payment_method_value text;
  payment_status_value text;
  payment_reference text;
  payment_proof text;
  payment_client_submission uuid;
  payment_created_at timestamptz;
  payment_paid_at timestamptz;
  payment_received_by uuid;
  payment_count integer;
  delivery_count integer;
  history_count integer;
  first_delivered_at timestamptz;
begin
  -- Every fresh delivery gets one canonical initial history row.
  select count(*) into history_count
    from public.delivery_status_history
   where delivery_id = '30000000-0000-0000-0000-000000000001'
     and previous_status is null
     and next_status = 'Pending'
     and changed_by is null;
  if history_count <> 1 then
    raise exception 'initial Pending history is not exactly one row';
  end if;

  -- Explicit zero confirmation persists the fee, total, confirmation flag,
  -- delivery fee, and eligible initial Cash/Unpaid placeholder values.
  result := public.set_order_delivery_fee(
    :'owner_auth_id'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    0::numeric
  );
  select o.delivery_fee, o.total_amount, o.delivery_fee_confirmed
    into order_fee, order_total, fee_confirmed
    from public.orders o
   where o.order_id = '00000000-0000-0000-0000-000000000001';
  if order_fee is distinct from 0
     or order_total is distinct from 100
     or fee_confirmed is not true
     or (result->>'deliveryFeeConfirmed')::boolean is not true then
    raise exception 'explicit zero-fee order persistence is incorrect';
  end if;
  select d.delivery_fee into delivery_fee_value
    from public.delivery d
   where d.order_id = '00000000-0000-0000-0000-000000000001';
  if delivery_fee_value is distinct from 0 then
    raise exception 'explicit zero-fee delivery persistence is incorrect';
  end if;
  select p.amount, p.payment_method, p.payment_status, p.reference_no,
         p.proof_path, p.client_submission_id, p.created_at, p.paid_at,
         p.received_by
    into payment_amount, payment_method_value, payment_status_value,
         payment_reference, payment_proof, payment_client_submission,
         payment_created_at, payment_paid_at, payment_received_by
    from public.payment p
   where p.payment_id = '40000000-0000-0000-0000-000000000001';
  if payment_amount is distinct from 100
     or payment_method_value is distinct from 'Cash'
     or payment_status_value is distinct from 'Unpaid'
     or payment_reference is not null
     or payment_proof is not null
     or payment_client_submission is not null
     or payment_created_at is null
     or payment_paid_at is not null
     or payment_received_by is not null then
    raise exception 'explicit zero-fee placeholder persistence is incorrect';
  end if;

  -- Confirmed zero permits Pending -> Preparing.
  result := public.set_employee_delivery_status(
    :'owner_auth_id'::uuid,
    '00000000-0000-0000-0000-000000000001'::uuid,
    'Preparing'
  );
  if result->>'deliveryStatus' is distinct from 'Preparing' then
    raise exception 'confirmed zero-fee Preparing transition failed';
  end if;

  -- Positive fee confirmation persists all relevant records.
  result := public.set_order_delivery_fee(
    :'staff_auth_id'::uuid,
    '00000000-0000-0000-0000-000000000002'::uuid,
    35.50::numeric
  );
  select o.delivery_fee, o.total_amount, o.delivery_fee_confirmed
    into order_fee, order_total, fee_confirmed
    from public.orders o
   where o.order_id = '00000000-0000-0000-0000-000000000002';
  select d.delivery_fee into delivery_fee_value
    from public.delivery d
   where d.order_id = '00000000-0000-0000-0000-000000000002';
  select p.amount, p.payment_method, p.payment_status, p.reference_no,
         p.proof_path, p.client_submission_id, p.created_at, p.paid_at,
         p.received_by
    into payment_amount, payment_method_value, payment_status_value,
         payment_reference, payment_proof, payment_client_submission,
         payment_created_at, payment_paid_at, payment_received_by
    from public.payment p
   where p.payment_id = '40000000-0000-0000-0000-000000000002';
  if order_fee is distinct from 35.50
     or order_total is distinct from 235.50
     or fee_confirmed is not true
     or delivery_fee_value is distinct from 35.50
     or payment_amount is distinct from 235.50
     or payment_method_value is distinct from 'Cash'
     or payment_status_value is distinct from 'Unpaid'
     or payment_reference is not null
     or payment_proof is not null
     or payment_client_submission is not null
     or payment_created_at is null
     or payment_paid_at is not null
     or payment_received_by is not null
     or (result->>'total')::numeric <> 235.50 then
    raise exception 'positive fee persistence is incorrect';
  end if;

  -- Unconfirmed zero must block Preparing with the function's fee-gate code.
  raised := false;
  begin
    perform public.set_employee_delivery_status(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000003'::uuid, 'Preparing');
  exception when others then
    get stacked diagnostics code = returned_sqlstate;
    if code <> '55000' then raise exception 'unexpected SQLSTATE for unconfirmed fee: %', code; end if;
    raised := true;
  end;
  if not raised then raise exception 'unconfirmed zero did not block Preparing'; end if;

  -- NULL, negative, NaN, Infinity, and -Infinity are rejected with 22023.
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000007'::uuid, null::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '22023' then raise exception 'unexpected NULL-fee SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'NULL fee was accepted'; end if;
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000007'::uuid, -1::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '22023' then raise exception 'unexpected negative-fee SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'negative fee was accepted'; end if;
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000007'::uuid, 'NaN'::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '22023' then raise exception 'unexpected NaN-fee SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'NaN fee was accepted'; end if;
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000007'::uuid, 'Infinity'::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '22023' then raise exception 'unexpected Infinity-fee SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'Infinity fee was accepted'; end if;
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000007'::uuid, '-Infinity'::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '22023' then raise exception 'unexpected -Infinity-fee SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception '-Infinity fee was accepted'; end if;

  -- Paid records are protected and unchanged with SQLSTATE 55000.
  select amount, payment_method, payment_status, reference_no, proof_path,
         client_submission_id, created_at, paid_at, received_by
    into payment_amount, payment_method_value, payment_status_value,
         payment_reference, payment_proof, payment_client_submission,
         payment_created_at, payment_paid_at, payment_received_by
    from public.payment
   where payment_id = '40000000-0000-0000-0000-000000000004';
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000004'::uuid, 5::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '55000' then raise exception 'unexpected Paid-protection SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'Paid payment did not block fee confirmation'; end if;
  if not exists (select 1 from public.payment where payment_id = '40000000-0000-0000-0000-000000000004' and amount is not distinct from payment_amount and payment_method is not distinct from payment_method_value and payment_status is not distinct from payment_status_value and reference_no is not distinct from payment_reference and proof_path is not distinct from payment_proof and client_submission_id is not distinct from payment_client_submission and created_at is not distinct from payment_created_at and paid_at is not distinct from payment_paid_at and received_by is not distinct from payment_received_by) then
    raise exception 'Paid payment changed';
  end if;

  -- Active GCash verification blocks fee confirmation with SQLSTATE 55000.
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000005'::uuid, 5::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '55000' then raise exception 'unexpected active-GCash SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'active GCash verification did not block fee confirmation'; end if;

  -- Rejected history remains unchanged; only the separate initial placeholder
  -- may be updated, and the record count remains two.
  select amount, payment_method, payment_status, reference_no, proof_path,
         client_submission_id, created_at, paid_at, received_by
    into payment_amount, payment_method_value, payment_status_value,
         payment_reference, payment_proof, payment_client_submission,
         payment_created_at, payment_paid_at, payment_received_by
    from public.payment
   where payment_id = '40000000-0000-0000-0000-000000000006';
  select count(*) into payment_count from public.payment where order_id = '00000000-0000-0000-0000-000000000006';
  if payment_count <> 2 then raise exception 'multiple payment records are not supported'; end if;
  perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000006'::uuid, 10::numeric);
  if not exists (select 1 from public.payment where payment_id = '40000000-0000-0000-0000-000000000006' and amount is not distinct from payment_amount and payment_method is not distinct from payment_method_value and payment_status is not distinct from payment_status_value and reference_no is not distinct from payment_reference and proof_path is not distinct from payment_proof and client_submission_id is not distinct from payment_client_submission and created_at is not distinct from payment_created_at and paid_at is not distinct from payment_paid_at and received_by is not distinct from payment_received_by) then
    raise exception 'Rejected GCash history changed';
  end if;
  if (select count(*) from public.payment where order_id = '00000000-0000-0000-0000-000000000006') <> 2 then
    raise exception 'payment record count changed after rejected-history confirmation';
  end if;
  if (select amount from public.payment where payment_id = '40000000-0000-0000-0000-000000000007') is distinct from 150 then
    raise exception 'the separate initial placeholder was not the only updated payment';
  end if;

  -- Missing delivery fails with P0002 and leaves every snapshot unchanged.
  select subtotal, delivery_fee, total_amount, delivery_fee_confirmed
    into order_subtotal, order_fee, order_total, fee_confirmed
    from public.orders
   where order_id = '00000000-0000-0000-0000-000000000008';
  select amount, payment_method, payment_status, reference_no, proof_path,
         client_submission_id, created_at, paid_at, received_by
    into payment_amount, payment_method_value, payment_status_value,
         payment_reference, payment_proof, payment_client_submission,
         payment_created_at, payment_paid_at, payment_received_by
    from public.payment
   where payment_id = '40000000-0000-0000-0000-000000000008';
  select count(*) into delivery_count from public.delivery where order_id = '00000000-0000-0000-0000-000000000008';
  if delivery_count <> 0 then raise exception 'missing-delivery fixture is not missing'; end if;
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000008'::uuid, 20::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> 'P0002' then raise exception 'unexpected missing-delivery SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'missing delivery did not fail'; end if;
  if not exists (select 1 from public.orders where order_id = '00000000-0000-0000-0000-000000000008' and subtotal is not distinct from order_subtotal and delivery_fee is not distinct from order_fee and total_amount is not distinct from order_total and delivery_fee_confirmed is not distinct from fee_confirmed) then
    raise exception 'missing delivery failure changed order state';
  end if;
  if not exists (select 1 from public.payment where payment_id = '40000000-0000-0000-0000-000000000008' and amount is not distinct from payment_amount and payment_method is not distinct from payment_method_value and payment_status is not distinct from payment_status_value and reference_no is not distinct from payment_reference and proof_path is not distinct from payment_proof and client_submission_id is not distinct from payment_client_submission and created_at is not distinct from payment_created_at and paid_at is not distinct from payment_paid_at and received_by is not distinct from payment_received_by) then
    raise exception 'missing delivery failure changed payment state';
  end if;
  if (select count(*) from public.delivery where order_id = '00000000-0000-0000-0000-000000000008') <> 0 then
    raise exception 'missing delivery failure created a delivery';
  end if;

  -- Unauthorized and inactive employees are rejected with 42501.
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'inactive_auth_id'::uuid, '00000000-0000-0000-0000-000000000010'::uuid, 1::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '42501' then raise exception 'unexpected inactive-fee SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'inactive employee was accepted for fee confirmation'; end if;
  raised := false;
  begin
    perform public.set_employee_delivery_status(:'inactive_auth_id'::uuid, '00000000-0000-0000-0000-000000000011'::uuid, 'Preparing');
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '42501' then raise exception 'unexpected inactive-status SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'inactive employee was accepted for status update'; end if;
  raised := false;
  begin
    perform public.set_order_delivery_fee(:'unauthorized_auth_id'::uuid, '00000000-0000-0000-0000-000000000010'::uuid, 1::numeric);
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '42501' then raise exception 'unexpected unauthorized-fee SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'unauthorized employee was accepted for fee confirmation'; end if;

  -- Sequential transitions, skipped-transition rejection, history, and delivered_at.
  perform public.set_order_delivery_fee(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000009'::uuid, 0::numeric);
  perform public.set_employee_delivery_status(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000009'::uuid, 'Preparing');
  raised := false;
  begin
    perform public.set_employee_delivery_status(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000009'::uuid, 'Delivered');
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '55000' then raise exception 'unexpected skipped-transition SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'skipped transition was accepted'; end if;
  perform public.set_employee_delivery_status(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000009'::uuid, 'Ready for Delivery');
  perform public.set_employee_delivery_status(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000009'::uuid, 'Out for Delivery');
  perform public.set_employee_delivery_status(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000009'::uuid, 'Delivered');
  select delivered_at into first_delivered_at from public.delivery where order_id = '00000000-0000-0000-0000-000000000009';
  if first_delivered_at is null then raise exception 'Delivered did not set delivered_at'; end if;
  raised := false;
  begin
    perform public.set_employee_delivery_status(:'owner_auth_id'::uuid, '00000000-0000-0000-0000-000000000009'::uuid, 'Preparing');
  exception when others then get stacked diagnostics code = returned_sqlstate; if code <> '55000' then raise exception 'unexpected terminal-status SQLSTATE: %', code; end if; raised := true; end;
  if not raised then raise exception 'Delivered accepted a further transition'; end if;
  if (select delivered_at from public.delivery where order_id = '00000000-0000-0000-0000-000000000009') <> first_delivered_at then
    raise exception 'delivered_at changed after first Delivered transition';
  end if;
  select count(*) into history_count from public.delivery_status_history where delivery_id = '30000000-0000-0000-0000-000000000009';
  if history_count <> 5 then raise exception 'unexpected transition history count: %', history_count; end if;
  if not exists (select 1 from public.delivery_status_history where delivery_id = '30000000-0000-0000-0000-000000000009' and previous_status = 'Out for Delivery' and next_status = 'Delivered' and changed_by = '20000000-0000-0000-0000-000000000001') then
    raise exception 'Delivered history audit row is incorrect';
  end if;
end;
$$;

rollback;
