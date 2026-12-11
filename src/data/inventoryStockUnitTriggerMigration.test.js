import fs from "node:fs";
import { describe, expect, it } from "vitest";

const migration = fs.readFileSync(
  new URL("../../supabase/migrations/20261210000003_prevent_inventory_stock_unit_changes.sql", import.meta.url),
  "utf8",
);

const unitChangeIsRejected = (oldUnit, newUnit) => oldUnit !== newUnit;

describe("inventory stock-unit immutability migration", () => {
  it("defines a schema-qualified restricted trigger function", () => {
    expect(migration).toContain("create or replace function public.prevent_inventory_stock_unit_change()");
    expect(migration).toContain("returns trigger");
    expect(migration).toContain("security definer");
    expect(migration).toContain("set search_path = ''");
    expect(migration).toContain("if old.unit is distinct from new.unit then");
    expect(migration).toContain("requires a dedicated conversion workflow");
    expect(migration).toContain("using errcode = '22023'");
  });

  it("attaches the guard to every inventory-item update and leaves inserts unguarded", () => {
    expect(migration).toContain("before update on public.inventory_item");
    expect(migration).toContain("for each row");
    expect(migration).toContain("execute function public.prevent_inventory_stock_unit_change()");
    expect(migration).not.toMatch(/before\s+insert\s+on\s+public\.inventory_item/i);
  });

  it("models the required unit transition behavior", () => {
    expect(unitChangeIsRejected("kg", "kg")).toBe(false);
    expect(unitChangeIsRejected(null, null)).toBe(false);
    expect(unitChangeIsRejected("kg", "g")).toBe(true);
    expect(unitChangeIsRejected("kg", null)).toBe(true);
    expect(unitChangeIsRejected(null, "kg")).toBe(true);
  });

  it("does not add a role-based bypass and keeps the trigger function non-public", () => {
    expect(migration).not.toMatch(/current_user|session_user|service_role\s*then/i);
    expect(migration).toContain("revoke all on function public.prevent_inventory_stock_unit_change() from public, anon, authenticated, service_role");
  });
});
