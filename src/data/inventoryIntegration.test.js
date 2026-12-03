import fs from "node:fs";
import { expect, it } from "vitest";

const migration = fs.readFileSync(
  new URL("../../supabase/migrations/20261202000004_inventory_order_integration.sql", import.meta.url),
  "utf8",
);

it("adds nullable order links and idempotency indexes to the existing movement table", () => {
  expect(migration).toContain("add column if not exists order_id uuid references public.orders(order_id) on delete set null");
  expect(migration).toContain("stock_movement_order_id_idx");
  expect(migration).toContain("stock_movement_order_stock_out_key");
  expect(migration).toContain("stock_movement_order_return_key");
  expect(migration).not.toContain("create table public.inventory");
  expect(migration).not.toContain("create table public.stock_movement");
});

it("requires Owner authorization for manual stock adjustments", () => {
  expect(migration).toContain("create or replace function public.adjust_inventory_stock");
  expect(migration).toContain("lower(r.role_name) = 'owner'");
  expect(migration).toContain("for update");
  expect(migration).toContain("insert into public.stock_movement");
  expect(migration).toContain("grant execute on function public.adjust_inventory_stock");
  expect(migration).toContain("to authenticated");
  expect(migration).toContain("p_movement_type is null");
  expect(migration).toContain("p_movement_type in ('Stock In', 'Purchase Receipt', 'Return') and p_quantity_delta < 0");
  expect(migration).toContain("p_movement_type in ('Stock Out', 'Waste') and p_quantity_delta > 0");
  expect(migration).toContain("Adjustment");
});

it("keeps current order status behavior while making preparation and cancellation atomic", () => {
  expect(migration).toContain("create or replace function public.set_order_status");
  expect(migration).toContain("v_current_status = 'Pending Confirmation' and p_order_status = 'Preparing'");
  expect(migration).toContain("v_current_status = 'Preparing' and p_order_status = 'Cancelled'");
  expect(migration).toContain("Order entered Preparing");
  expect(migration).toContain("Cancelled order restoration");
  expect(migration).toContain("Set and confirm the delivery fee before preparing this order.");
  expect(migration).toContain("completed_at = v_completed_at");
  expect(migration).toContain("v_item.item_name, abs(p_quantity_delta), v_item.qty_on_hand");
  expect(migration).toContain("v_item.item_name, v_requirement.required_quantity, v_item.qty_on_hand");
  expect(migration).toContain("Existing Stock Out for % records quantity %, but the current recipe requirement is %.");
  expect(migration).toContain("v_deducted <> v_requirement.required_quantity");
  expect(migration).toContain("select sm.quantity into v_deducted");
  expect(migration).toContain("using errcode = '22003'");
});
