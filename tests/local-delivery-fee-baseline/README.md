# Local delivery-fee and delivery-status baseline

This directory contains a disposable, local-only PostgreSQL/Supabase test
baseline for the current delivery-fee and delivery-status RPCs. It is not a
production schema export and is intentionally independent of the application
migration chain.

## Scope

The baseline contains only these application tables:

- `public.role`
- `public.employee`
- `public.orders`
- `public.delivery`
- `public.payment`
- `public.delivery_status_history`

It installs the current `record_delivery_status_history()` trigger function,
the delivery insert trigger, and the exact current bodies of:

- `set_order_delivery_fee(uuid, uuid, numeric)`
- `set_employee_delivery_status(uuid, uuid, text)`

The RPC bodies are copied from
`supabase/migrations/20261201000000_delivery_fee_status_guards.sql`; they are
not simplified or rewritten for the tests.

## Prerequisites

1. A disposable local Supabase/PostgreSQL instance must already be running.
2. The local Supabase Auth schema must exist, including `auth.users`.
3. The local roles `anon`, `authenticated`, and `service_role` must exist.
4. The local database must provide `pgcrypto` and `gen_random_uuid()`.
5. Create four synthetic local Auth users through the local Auth API and record
   their UUIDs. Do not use production users or tokens.
6. Use `psql` with a database owner/admin connection for setup and fixture
   loading. RPC calls in the test script run under `service_role`.

No commands have been run by this repository task. Docker, Supabase, and a
database are not required to inspect these files, but they are required to
execute the SQL tests.

## Fresh-database setup

From the repository root, in a disposable local database only:

```text
psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/local-delivery-fee-baseline/baseline.sql
psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v owner_auth_id="<local-owner-auth-uuid>" \
  -v staff_auth_id="<local-staff-auth-uuid>" \
  -v inactive_auth_id="<local-inactive-auth-uuid>" \
  -v unauthorized_auth_id="<local-unauthorized-auth-uuid>" \
  -f tests/local-delivery-fee-baseline/fixtures.sql
psql "$LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v owner_auth_id="<local-owner-auth-uuid>" \
  -v staff_auth_id="<local-staff-auth-uuid>" \
  -v inactive_auth_id="<local-inactive-auth-uuid>" \
  -v unauthorized_auth_id="<local-unauthorized-auth-uuid>" \
  -f tests/local-delivery-fee-baseline/delivery-fee-status.test.sql
```

The fixture and test scripts use fixed synthetic UUIDs for application rows so
they can be reviewed and cleaned predictably. Do not point these commands at a
production URL or a shared development database.

`baseline.sql` is intended for a fresh disposable database. It creates the
reconstructed tables and functions, but it does not recreate Auth schemas,
database roles, or Supabase built-ins. The trigger and initial-history index are
safe to encounter again, but the six application tables themselves are not a
general-purpose schema migration.

## Fixture loading

Create four synthetic users through the local Auth API first, then run
`fixtures.sql` with their UUIDs. The fixture script creates only synthetic
roles, employees, orders, deliveries, payments, and trigger-generated history.
Order `...000008` intentionally has no delivery row and is reserved for the
missing-delivery rollback test.

## Test execution

Run `delivery-fee-status.test.sql` after fixture loading. It runs inside one
transaction and rolls back its test changes. It does not prove production
behavior or replace live/local SQL integration testing.

## Cleanup

After tests, run the cleanup statements in `cleanup.sql` as a local database
owner. They remove only the fixed synthetic fixture rows. Drop the six tables,
functions, trigger, and index afterward if the disposable database is not being
discarded. The cleanup script deliberately does not touch `auth.users`; remove
the synthetic local Auth users through the local Auth tooling.

## Concurrency testing

`concurrency-test.sql` contains separate Session A and Session B command
blocks. Session A confirms the fee inside an open transaction while Session B
attempts `Pending -> Preparing`. Session B uses a bounded timeout and should
remain blocked on the order-row lock until Session A explicitly commits. The
file includes final-state assertions and a separate complete manual scenario
for competing fee updates.

Concurrency testing requires the same isolated disposable local database and
the same synthetic Auth UUID variables. It must not be run against production.

## Reconstructed assumptions

These definitions are the minimum contract proven by the current RPC bodies,
not an exact production schema:

- `role.role_id`, `employee.employee_id`, `orders.order_id`,
  `delivery.delivery_id`, `payment.payment_id`, and
  `delivery_status_history.delivery_status_history_id` are UUIDs.
- `employee.auth_user_id` is a unique UUID foreign key to `auth.users(id)`.
- Employee authorization uses `employee.role_id -> role.role_id`,
  `role.role_name` values `Owner` and `Staff`, and a case-insensitive active
  status value of `active`.
- One delivery exists per order, enforced by a unique `delivery.order_id`.
- Payment methods and statuses are text values because the RPCs compare text
  literals. The exact production domains/enums are not available locally.
- `orders.subtotal`, `orders.delivery_fee`, `orders.total_amount`,
  `delivery.delivery_fee`, and `payment.amount` are numeric.
- Timestamp columns are `timestamptz`.
- The target RPCs are `SECURITY DEFINER` and executable only by `service_role`.
  Their ownership is determined by the role that executes `baseline.sql`; the
  baseline does not explicitly set ownership.

The baseline does not recreate `is_owner()`, `is_staff()`,
`get_current_employee_id()`, customer/catalog/storage tables, or application
submission RPCs, as approved for this focused test scope.

## Limitations

- The scripts cannot prove production schema compatibility.
- Mocked/frontend tests do not replace these SQL integration tests.
- The concurrency procedure requires two separate database sessions.
- The scripts do not test customer order submission, storage, catalog data,
  Edge Functions, RLS policies from production, or payment-upload workflows.
- `service_role` is used to exercise the same trusted backend execution path;
  browser clients must not call these RPCs directly.
