-- Local-only two-session concurrency procedure. Do not run against production.
-- For an executable two-session assertion, use the companion
-- customer-address-atomic-concurrency.ps1 harness with a disposable local
-- PostgreSQL connection. This file remains the manual psql fallback.
-- Use the same customer_id, auth_user_id, and expected serialized value in both
-- sessions. The RPC must be installed by the new migration first.

-- Session A:
-- begin;
-- select public.update_customer_delivery_address_atomic(
--   '<customer-uuid>'::uuid,
--   '<auth-user-uuid>'::uuid,
--   '<expected-serialized-address>'::text,
--   '{"houseNumber":"A","street":"Concurrent Street"}'::text
-- ); -- must return true; keep this transaction open

-- Session B, before Session A commits:
-- begin;
-- select public.update_customer_delivery_address_atomic(
--   '<customer-uuid>'::uuid,
--   '<auth-user-uuid>'::uuid,
--   '<expected-serialized-address>'::text,
--   '{"houseNumber":"B","street":"Concurrent Street"}'::text
-- ); -- waits for Session A, then must return false
-- rollback;

-- Session A:
-- commit;

-- Cleanup: after Session A commits, verify the fixture now contains address A.
-- In the disposable database, begin a separate transaction, restore the exact
-- original value (using NULL rather than an empty string when it was NULL),
-- verify the restored value, then COMMIT the restoration. If verification
-- fails or the current value is unexpected, ROLLBACK and do not overwrite it.
-- The PowerShell harness performs this cleanup and verification automatically.
