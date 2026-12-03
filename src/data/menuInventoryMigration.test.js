import fs from "node:fs";
import { expect, it } from "vitest";

const migration = fs.readFileSync(
  new URL("../../supabase/migrations/20261203000000_menu_inventory_availability.sql", import.meta.url),
  "utf8",
);

it("defines customer availability from recipes and inventory stock", () => {
  expect(migration).toContain("get_menu_inventory_availability");
  expect(migration).toContain("recipe");
  expect(migration).toContain("inventory_item");
  expect(migration).toContain("qty_on_hand");
  expect(migration).toContain("required_quantity");
  expect(migration).toContain("available_quantity");
});

it("reserves stock atomically before accepting a customer order", () => {
  expect(migration).toContain("inventory_order_reservation");
  expect(migration).toContain("for update");
  expect(migration).toContain("reserve_customer_order_inventory");
  expect(migration).toContain("using errcode = '22003'");
  expect(migration).toContain("submit_customer_order_with_pricing");
  expect(migration).toContain("order_status in ('Pending', 'Pending Confirmation')");
  expect(migration).toContain("A recipe is required before this menu item can be ordered.");
});

it("keeps reservation retries idempotent after lifecycle transitions", () => {
  expect(migration).toContain("where submission_id = v_submission_id");
  expect(migration).not.toContain("where submission_id = v_submission_id\n       and status = 'reserved'");
});

it("forces service-role submissions through the reservation wrapper", () => {
  expect(migration).toContain("submit_customer_order_with_pricing(uuid, jsonb)");
  expect(migration).toContain("from public, anon, authenticated, service_role");
  expect(migration).toContain("grant execute on function public.submit_customer_order(uuid, jsonb)");
  expect(migration).toContain("to service_role");
});

it("consumes and releases reservations only after existing stock movements", () => {
  expect(migration).toContain("status in ('reserved', 'consumed', 'released')");
  expect(migration).toContain("sync_inventory_order_reservations");
  expect(migration).toContain("set status = 'consumed'");
  expect(migration).toContain("set status = 'released'");
  expect(migration).toContain("Preparing order inventory deduction was not recorded.");
  expect(migration).toContain("Cancelled order inventory restoration was not recorded.");
  expect(migration).toContain("status in ('reserved', 'consumed')");
});

it("does not replace preparation deduction or cancellation restoration", () => {
  const existingIntegration = fs.readFileSync(
    new URL("../../supabase/migrations/20261202000004_inventory_order_integration.sql", import.meta.url),
    "utf8",
  );
  expect(existingIntegration).toContain("Order entered Preparing");
  expect(existingIntegration).toContain("Cancelled order restoration");
});

it("rechecks pending reservations before preparing an order", () => {
  expect(migration).toContain("create or replace function public.set_order_status(");
  expect(migration).toContain("hashtextextended('motopots-inventory-' || v_requirement.inventory_id::text, 0)");
  expect(migration).toContain("reservation_row.order_id is distinct from p_order_id");
  expect(migration).toContain("reservation_row.status = 'reserved'");
  expect(migration).toContain("reserved_order.order_status in ('Pending', 'Pending Confirmation')");
  expect(migration).toContain("after pending customer reservations");
});

it("preserves status authorization, delivery validation, and stock movements", () => {
  expect(migration).toContain("lower(r.role_name) in ('owner', 'staff')");
  expect(migration).toContain("Set and confirm the delivery fee before preparing this order.");
  expect(migration).toContain("'Stock Out', v_requirement.required_quantity, 'Order entered Preparing'");
  expect(migration).toContain("'Return', v_requirement.restore_quantity, 'Cancelled order restoration'");
  expect(migration).toContain("grant execute on function public.set_order_status(uuid, uuid, text) to service_role");
});
