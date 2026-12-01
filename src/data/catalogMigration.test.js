import { expect, it } from "vitest";
import fs from "node:fs";

const migration = fs.readFileSync(
  new URL("../../supabase/migrations/20261201000002_menu_catalog_storage_and_grants.sql", import.meta.url),
  "utf8",
);
const promoMigration = fs.readFileSync(
  new URL("../../supabase/migrations/20261201000003_promotional_catalog_pricing.sql", import.meta.url),
  "utf8",
);

it("keeps catalog writes Owner-only and transactional", () => {
  expect(migration).toContain("create or replace function public.save_menu_catalog_item");
  expect(migration).toContain("security invoker");
  expect(migration).toContain("if not public.is_owner() then");
  expect(migration).toContain("grant execute on function public.save_menu_catalog_item");
  expect(migration).toContain("to authenticated");
  expect(migration).toContain("is_available = false");
  expect(migration).toContain("Variant does not belong to this menu item.");
  expect(migration).toContain("Option group does not belong to this menu item.");
  expect(migration).toContain("Option does not belong to this menu item.");
  expect(migration).toContain("Option destination group does not belong to this menu item.");
  expect(migration).toContain("Variant archive ID does not belong to this menu item.");
  expect(migration).toContain("Option archive ID does not belong to this menu item.");
});

it("removes excessive browser privileges without changing payment proofs", () => {
  expect(migration).toContain("revoke truncate, references, trigger");
  expect(migration).toContain("from anon, authenticated");
  expect(migration).toContain("revoke insert, update, delete");
  expect(migration).toContain("'menu-images'");
  expect(migration).toContain("on conflict (id) do nothing");
  expect(migration).not.toContain("payment-proofs");
});

it("defines the Owner-only menu image SELECT policy", () => {
  expect(migration).toContain('drop policy if exists "Active owners can view menu images" on storage.objects;');
  expect(migration).toContain('create policy "Active owners can view menu images"');
  expect(migration).toContain("on storage.objects for select to authenticated");
  expect(migration).toContain("bucket_id = 'menu-images'");
  expect(migration).toContain("and (select public.is_owner())");
});

it("declares the RPC validation contract before the first catalog write", () => {
  // This is a static migration-contract test. Actual exception behavior and
  // rollback require PostgreSQL integration testing and are not proven here.
  const validationStart = migration.indexOf("-- Validate the complete payload before performing any writes.");
  const firstMenuWrite = Math.min(
    migration.indexOf("insert into public.menu_item"),
    migration.indexOf("update public.menu_item"),
  );

  expect(validationStart).toBeGreaterThan(-1);
  expect(firstMenuWrite).toBeGreaterThan(validationStart);
  expect(migration).toContain("if p_is_available is null then");
  expect(migration).toContain("Menu item availability is required.");
  expect(migration).toContain("Variants must be a JSON array.");
  expect(migration).toContain("Option groups must be a JSON array.");
  expect(migration).toContain("Invalid variant payload.");
  expect(migration).toContain("Invalid option group payload.");
  expect(migration).toContain("Invalid option payload.");
  expect(migration).toContain("Invalid selection limits.");
  expect(migration).toContain("Duplicate variant IDs are not allowed.");
  expect(migration).toContain("Duplicate option group IDs are not allowed.");
  expect(migration).toContain("Duplicate option IDs are not allowed.");
  expect(migration).toContain("A variant cannot be active and archived in the same payload.");
  expect(migration).toContain("An option cannot be active and archived in the same payload.");
  expect(migration).toContain("Category does not exist.");

  const preflightMarkers = [
    "Preflight: variant ID does not exist for this menu item.",
    "Preflight: variant archive ID does not belong to this menu item.",
    "Preflight: option group ID does not belong to this menu item.",
    "Preflight: option ID does not belong to this menu item.",
    "Preflight: option destination group does not belong to this menu item.",
    "Preflight: option archive ID does not belong to this menu item.",
    "Preflight: new menu items cannot reference existing variants.",
    "Preflight: new menu items cannot archive existing variants.",
    "Preflight: new menu items cannot reference existing option groups.",
    "Preflight: new menu items cannot reference existing options.",
    "Preflight: new menu items cannot archive existing options.",
  ];

  preflightMarkers.forEach((marker) => {
    const markerPosition = migration.indexOf(marker);
    expect(markerPosition, marker).toBeGreaterThan(validationStart);
    expect(markerPosition, marker).toBeLessThan(firstMenuWrite);
  });
});

it("defines database-backed promotional pricing without duplicating menu items", () => {
  expect(promoMigration).toContain("add column if not exists promo_price numeric");
  expect(promoMigration).toContain("item_variant_promo_price_check");
  expect(promoMigration).toContain("create or replace function public.set_menu_item_promotions");
  expect(promoMigration).toContain("security invoker");
  expect(promoMigration).toContain("if not public.is_owner() then");
  expect(promoMigration).toContain("promo_price > 0 and promo_price < price");
  expect(promoMigration).toContain("coalesce(v.promo_price, v.price)");
  expect(promoMigration).not.toContain("insert into public.menu_item");
});
