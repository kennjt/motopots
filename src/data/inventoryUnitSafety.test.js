import { describe, expect, it } from "vitest";
import { assertInventoryStockUnitsUnchanged } from "./inventoryStorage";

describe("inventory stock-unit safety", () => {
  const existing = { id: "milk", name: "Milk", unit: "gal", stock: 5, threshold: 1 };

  it("allows ordinary edits and conversion-rule changes when the stock unit is unchanged", () => {
    expect(() => assertInventoryStockUnitsUnchanged(
      [existing],
      [{ ...existing, name: "Whole Milk", stock: 4, threshold: 2, conversionRules: [{ unitCode: "ml", baseUnit: "ml", toBaseFactor: 1 }] }],
    )).not.toThrow();
  });

  it("rejects an existing stock-unit change without mutating quantities", () => {
    const attempted = { ...existing, unit: "L", stock: 5, threshold: 1 };
    expect(() => assertInventoryStockUnitsUnchanged([existing], [attempted])).toThrow(/stock unit.*immutable/i);
    expect(attempted).toMatchObject({ unit: "L", stock: 5, threshold: 1 });
    expect(existing).toMatchObject({ unit: "gal", stock: 5, threshold: 1 });
  });

  it("allows a new item to choose its initial stock unit", () => {
    expect(() => assertInventoryStockUnitsUnchanged([], [{ id: "flour", name: "Flour", unit: "kg", stock: 5, threshold: 1 }])).not.toThrow();
  });
});
