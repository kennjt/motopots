import { describe, expect, it } from "vitest";
import { serializeRecipeMeasurementUnit, updateRecipeIngredientLine } from "./inventoryStorage";

describe("recipe measurement-unit serialization", () => {
  it("preserves NULL for an unchanged legacy recipe", () => {
    expect(serializeRecipeMeasurementUnit({ unit: "g", measurementUnit: null })).toBeNull();
  });

  it("preserves NULL for a legacy galoon recipe row", () => {
    expect(serializeRecipeMeasurementUnit({ unit: "galoon", measurementUnit: null })).toBeNull();
  });

  it("preserves NULL for an unchanged Egg tray recipe row", () => {
    expect(serializeRecipeMeasurementUnit({ unit: "tray", measurementUnit: null })).toBeNull();
  });

  it("serializes an explicitly selected Egg pcs unit", () => {
    expect(serializeRecipeMeasurementUnit({ unit: "pcs", measurementUnit: "pcs" })).toBe("pcs");
  });

  it("saves an explicitly selected unit", () => {
    expect(serializeRecipeMeasurementUnit({ unit: "kg", measurementUnit: "kg" })).toBe("kg");
  });

  it("preserves an unchanged explicitly configured unit", () => {
    expect(serializeRecipeMeasurementUnit({ unit: "g", measurementUnit: "g" })).toBe("g");
  });

  it("keeps the existing default behavior for new recipes", () => {
    expect(serializeRecipeMeasurementUnit({ unit: "kg" })).toBe("kg");
    expect(serializeRecipeMeasurementUnit({ unit: "packs" })).toBeNull();
  });

  it("resets the previous unit when switching from kg to g", () => {
    const line = updateRecipeIngredientLine(
      { ingredientId: "flour", unit: "kg", measurementUnit: "kg" },
      "ingredientId",
      "sugar",
      { id: "sugar", unit: "g" },
      false,
    );
    expect(line).toEqual({ ingredientId: "sugar", unit: "g", measurementUnit: null });
  });

  it("resets the previous unit when switching to a legacy packs ingredient", () => {
    const line = updateRecipeIngredientLine(
      { ingredientId: "flour", unit: "kg", measurementUnit: "kg" },
      "ingredientId",
      "packs",
      { id: "packs", unit: "packs" },
      false,
    );
    expect(line).toEqual({ ingredientId: "packs", unit: "packs", measurementUnit: null });
  });

  it("preserves new-recipe default behavior after ingredient selection", () => {
    const line = updateRecipeIngredientLine(
      { ingredientId: "", unit: "", measurementUnit: undefined },
      "ingredientId",
      "flour",
      { id: "flour", unit: "kg" },
      true,
    );
    expect(line.unit).toBe("kg");
    expect(serializeRecipeMeasurementUnit(line)).toBe("kg");
  });
});
