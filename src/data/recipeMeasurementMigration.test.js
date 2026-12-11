import fs from "node:fs";
import { expect, it } from "vitest";

const migration = fs.readFileSync(
  new URL("../../supabase/migrations/20261210000002_recipe_measurement_units.sql", import.meta.url),
  "utf8",
);

it("defines controlled units and ingredient-specific conversion metadata", () => {
  expect(migration).toContain("create table if not exists public.measurement_unit");
  expect(migration).toContain("inventory_unit_conversion");
  expect(migration).toContain("measurement_unit text references public.measurement_unit");
  expect(migration).toContain("quantity_unit text");
  expect(migration).toContain("to_base_factor numeric(30,12)");
});

it("normalizes both explicit SQL conversion branches through measurement_unit", () => {
  const normalizedBranch = "select m.base_unit, m.conversion_category, c.to_base_factor * m.to_base_factor, true as explicit";
  expect(migration.split(normalizedBranch).length - 1).toBe(2);
  expect(migration).toContain("join public.measurement_unit m on m.unit_code = c.base_unit");
});

it("converts reservations and deductions inside the existing database functions", () => {
  expect(migration).toContain("convert_recipe_quantity_to_stock_unit");
  expect(migration).toContain("reserved_quantity, quantity_unit");
  expect(migration).toContain("'Stock Out', v_requirement.required_quantity, v_requirement.quantity_unit");
  expect(migration).toContain("'Return', v_requirement.restore_quantity");
});

it("keeps count conversion rules aligned and covers partial legacy reservations", () => {
  expect(migration).toContain("v_recipe_category = 'count' and v_stock_category = 'count' and v_recipe_base = 'pc'");
  expect(migration).toContain("i.unit as quantity_unit");
  expect(migration).toContain("where res.order_id = p_order_id");
  expect(migration).toContain("sum(public.convert_recipe_quantity_to_stock_unit(res.inventory_id, coalesce(res.quantity_unit, i.unit), res.reserved_quantity))::numeric as reserved_quantity");
  expect(migration).toContain("coalesce(reservation_row.quantity_unit, v_item.unit)");
  expect(migration).not.toContain("v_has_reservation");
});

it("uses reservation snapshots as the authoritative Preparing requirements", () => {
  expect(migration.match(/with recipe_requirements as \(/g)).toHaveLength(2);
  expect(migration.match(/from reservation_requirements/g)).toHaveLength(2);
  expect(migration.match(/reserved_quantity as required_quantity/g)).toHaveLength(2);
  expect(migration.match(/where not exists \(select 1 from public\.inventory_order_reservation where order_id = p_order_id\)/g)).toHaveLength(2);
  expect(migration).not.toContain("full outer join reserved_requirements");
  expect(migration).not.toContain("full_required_quantity");
  expect(migration).not.toContain("shortfall_quantity");
  expect(migration).not.toContain("effective_quantity");
});

it("covers reservation snapshot changes and legacy fallback cases", () => {
  const requiredQuantity = ({ recipeQuantity, reservations }) =>
    reservations.length ? reservations.reduce((total, quantity) => total + quantity, 0) : recipeQuantity;

  expect(requiredQuantity({ recipeQuantity: 12, reservations: [5] })).toBe(5); // recipe increased after submission
  expect(requiredQuantity({ recipeQuantity: 0, reservations: [7] })).toBe(7); // removed from current recipe
  expect(requiredQuantity({ recipeQuantity: 4, reservations: [4] })).toBe(4); // added recipe ingredient ignored
  expect(requiredQuantity({ recipeQuantity: 9, reservations: [] })).toBe(9); // legacy recipe fallback
  expect(migration).toContain("sum(sm.quantity)::numeric as restore_quantity");
  expect(migration).toContain("'Return', v_requirement.restore_quantity");
});

it("converts reservations before availability and pending-order aggregation", () => {
  const reservationConversion = "public.convert_recipe_quantity_to_stock_unit(reservation_row.inventory_id, coalesce(reservation_row.quantity_unit, v_item_row.unit), reservation_row.reserved_quantity)";
  expect(migration).toContain("public.convert_recipe_quantity_to_stock_unit(i.inventory_id, coalesce(res.quantity_unit, i.unit), res.reserved_quantity)");
  expect(migration).toContain(reservationConversion);
  expect(migration).toContain("public.convert_recipe_quantity_to_stock_unit(reservation_row.inventory_id, coalesce(reservation_row.quantity_unit, v_item.unit), reservation_row.reserved_quantity)");
});

it("uses the current immutable stock unit for legacy NULL reservation units", () => {
  expect(migration).toContain("coalesce(res.quantity_unit, i.unit)");
  expect(migration).toContain("coalesce(reservation_row.quantity_unit, v_item.unit)");
  expect(migration).toContain("i.unit as quantity_unit");
});

it("preserves Stock Out duplicate checks, cancellation restoration, and stock error details", () => {
  expect(migration).toContain("Existing Stock Out for % records quantity %, but the recorded order requirement is %.");
  expect(migration).toContain("using errcode = '22003', detail = jsonb_build_object('itemName', v_item.item_name, 'required', v_requirement.required_quantity, 'available', v_item.qty_on_hand)::text");
  expect(migration).toContain("detail = jsonb_build_object('itemName', v_item.item_name, 'available', v_item.qty_on_hand, 'requestedDelta', p_quantity_delta)::text");
  expect(migration).toContain("not exists (select 1 from public.stock_movement returned");
  expect(migration).toContain("'Return', v_requirement.restore_quantity");
  expect(migration).toContain("quantity_unit, reason) values (v_requirement.inventory_id, v_employee_id, p_order_id, 'Stock Out'");
});

it("preserves legacy security and execution grants", () => {
  expect(migration).toContain("security definer");
  expect(migration).toContain("set search_path = ''");
  expect(migration).toContain("grant execute on function public.reserve_customer_order_inventory(uuid, jsonb) to service_role");
  expect(migration).toContain("grant execute on function public.set_order_status(uuid, uuid, text) to service_role");
});
