import { describe, expect, it } from "vitest";
import { convertQuantity, getIngredientConversionRules, getMeasurementUnitCategory, getRecipeMeasurementUnitOptions, resolveRecipeMeasurementUnit } from "./measurementUnits";

describe("measurement unit conversion", () => {
  it("converts weight using the defined factors", () => {
    expect(convertQuantity(1, "kg", "g").quantity).toBe(1000);
    expect(convertQuantity(500, "g", "kg").quantity).toBe(0.5);
    expect(convertQuantity(1, "g", "mg").quantity).toBe(1000);
  });

  it("converts the required volume standards", () => {
    expect(convertQuantity(250, "ml", "L").quantity).toBe(0.25);
    expect(convertQuantity(250, "ml", "gal").quantity).toBeCloseTo(250 / 3785.411784, 12);
    expect(convertQuantity(3, "tbsp", "ml").quantity).toBe(30);
    expect(convertQuantity(2, "tsp", "ml").quantity).toBe(10);
  });

  it("converts the Philippine metric galoon definition in both directions", () => {
    expect(convertQuantity(1, "galoon", "L").quantity).toBeCloseTo(3.785, 12);
    expect(convertQuantity(1, "galoon", "ml").quantity).toBeCloseTo(3785, 12);
    expect(convertQuantity(1, "L", "ml").quantity).toBe(1000);
    expect(convertQuantity(1, "galoon", "tbsp").quantity).toBeCloseTo(378.5, 12);
    expect(convertQuantity(1, "galoon", "tsp").quantity).toBeCloseTo(757, 12);
    expect(convertQuantity(1, "galoon", "cup").quantity).toBeCloseTo(15.14, 12);
    expect(convertQuantity(3.785, "L", "galoon").quantity).toBeCloseTo(1, 12);
    expect(convertQuantity(3785, "ml", "galoon").quantity).toBeCloseTo(1, 12);
  });

  it("converts the interchangeable piece units but not unrelated count units", () => {
    expect(convertQuantity(2, "pc", "piece")).toEqual({ supported: true, quantity: 2, reason: "" });
    expect(convertQuantity(3, "whole", "pc")).toEqual({ supported: true, quantity: 3, reason: "" });
    expect(convertQuantity(1, "pc", "slice").supported).toBe(false);
    expect(convertQuantity(1, "slice", "portion").supported).toBe(false);
    expect(convertQuantity(1, "scoop", "pc").supported).toBe(false);
  });

  it("does not automatically convert packaging units", () => {
    expect(convertQuantity(1, "pack", "box").supported).toBe(false);
    expect(convertQuantity(1, "bottle", "ml").supported).toBe(false);
  });

  it("requires explicit ingredient rules for non-universal conversions", () => {
    expect(convertQuantity(1, "pack", "g").supported).toBe(false);
    expect(convertQuantity(1, "pack", "g", [{ unitCode: "pack", baseUnit: "g", toBaseFactor: 500 }])).toEqual({
      supported: true,
      quantity: 500,
      reason: "",
    });
    expect(convertQuantity(1, "g", "ml", [{ unitCode: "g", baseUnit: "ml", toBaseFactor: 1.2 }])).toEqual({
      supported: true,
      quantity: 1.2,
      reason: "",
    });
  });

  it("normalizes explicit mappings through the referenced standard unit", () => {
    expect(convertQuantity(1, "sack", "g", [{ unitCode: "sack", baseUnit: "kg", toBaseFactor: 2 }])).toEqual({
      supported: true,
      quantity: 2000,
      reason: "",
    });
    expect(convertQuantity(1, "bottle", "L", [{ unitCode: "bottle", baseUnit: "ml", toBaseFactor: 500 }])).toEqual({
      supported: true,
      quantity: 0.5,
      reason: "",
    });
    expect(convertQuantity(1000, "g", "bag", [{ unitCode: "bag", baseUnit: "kg", toBaseFactor: 2 }])).toEqual({
      supported: true,
      quantity: 0.5,
      reason: "",
    });
    expect(convertQuantity(1, "sack", "ml", [{ unitCode: "sack", baseUnit: "kg", toBaseFactor: 2 }]).supported).toBe(false);
  });

  it("rejects invalid conversion factors", () => {
    expect(convertQuantity(1, "bottle", "ml", [{ unitCode: "bottle", baseUnit: "ml", toBaseFactor: 0 }]).supported).toBe(false);
    expect(convertQuantity(1, "bottle", "ml", [{ unitCode: "bottle", baseUnit: "g", toBaseFactor: 500 }]).supported).toBe(false);
  });

  it("preserves exact legacy stock units and resolves NULL recipe units to stock units", () => {
    const legacyOption = getRecipeMeasurementUnitOptions("galoon").find((unit) => unit.code === "galoon");
    expect(legacyOption).toEqual({ code: "galoon", label: "galoon" });
    expect(resolveRecipeMeasurementUnit(null, "galoon")).toBe("galoon");
    expect(convertQuantity(1, "galoon", "galoon")).toEqual({ supported: true, quantity: 1, reason: "" });
  });

  it("treats the legacy gallon spellings as equivalent volume units", () => {
    expect(convertQuantity(1, "galloon", "galoon")).toEqual({ supported: true, quantity: 1, reason: "" });
  });

  it("filters catalog units by a controlled stock category", () => {
    expect(getRecipeMeasurementUnitOptions("kg").map((unit) => unit.code)).toEqual(["kg", "g", "mg"]);
    expect(getRecipeMeasurementUnitOptions("pcs").map((unit) => unit.code)).toEqual(["pcs"]);
  });

  it("filters legacy volume and packaging units without inventing conversions", () => {
    expect(getRecipeMeasurementUnitOptions("galoon").map((unit) => unit.code)).toEqual(["L", "ml", "cup", "tbsp", "tsp", "galoon"]);
    expect(getRecipeMeasurementUnitOptions("box").map((unit) => unit.code)).toEqual(["box"]);
    expect(getRecipeMeasurementUnitOptions("box", [{ unitCode: "pack", baseUnit: "box", toBaseFactor: 2 }]).map((unit) => unit.code)).toEqual(["pack", "box"]);
  });

  it("classifies known legacy aliases without changing their values", () => {
    expect(getMeasurementUnitCategory("galoon")).toBe("volume");
    expect(getMeasurementUnitCategory("galloon")).toBe("volume");
    expect(getMeasurementUnitCategory("pcs")).toBe("count");
    expect(getMeasurementUnitCategory("packs")).toBe("packaging");
    expect(getMeasurementUnitCategory("box")).toBe("packaging");
    expect(getMeasurementUnitCategory("bucket")).toBe("packaging");
    expect(getMeasurementUnitCategory("tray")).toBe("packaging");
    expect(getRecipeMeasurementUnitOptions("galoon").at(-1).code).toBe("galoon");
    expect(getRecipeMeasurementUnitOptions("galloon").at(-1).code).toBe("galloon");
  });

  it("allows volume options only when a legacy stock-unit mapping supplies conversion support", () => {
    const options = getRecipeMeasurementUnitOptions("galoon").map((unit) => unit.code);
    expect(options).toEqual(["L", "ml", "cup", "tbsp", "tsp", "galoon"]);
    expect(options).not.toContain("gal");
    expect(options).not.toContain("qt");
    expect(options).not.toContain("pt");
    expect(options).not.toContain("kg");
  });

  it("gives galloon the same conversion behavior without changing its stored code", () => {
    expect(getRecipeMeasurementUnitOptions("galloon").map((unit) => unit.code)).toEqual(["L", "ml", "cup", "tbsp", "tsp", "galloon"]);
    expect(convertQuantity(1, "galloon", "L").quantity).toBeCloseTo(3.785, 12);
    expect(convertQuantity(1, "L", "galloon").quantity).toBeCloseTo(1 / 3.785, 12);
  });

  it("adds the Egg-only tray conversion without making tray globally convertible", () => {
    const eggRules = getIngredientConversionRules({ name: "Egg", unit: "tray" });
    expect(getRecipeMeasurementUnitOptions("tray", eggRules).map((unit) => unit.code)).toEqual(["tray", "pcs"]);
    expect(getRecipeMeasurementUnitOptions("tray").map((unit) => unit.code)).toEqual(["tray"]);
    expect(convertQuantity(1, "pcs", "tray", eggRules).quantity).toBeCloseTo(1 / 30, 12);
    expect(convertQuantity(15, "pcs", "tray", eggRules).quantity).toBeCloseTo(0.5, 12);
    expect(convertQuantity(30, "pcs", "tray", eggRules).quantity).toBeCloseTo(1, 12);
    expect(convertQuantity(1, "tray", "pcs", eggRules).quantity).toBe(30);
  });

  it("includes only explicitly mapped units that the existing conversion logic supports", () => {
    const options = getRecipeMeasurementUnitOptions("kg", [
      { unitCode: "sack", baseUnit: "kg", toBaseFactor: 2 },
      { unitCode: "bottle", baseUnit: "ml", toBaseFactor: 500 },
    ]);
    expect(options.map((unit) => unit.code)).toEqual(["kg", "g", "mg", "sack"]);
  });

  it("refreshes options when the selected ingredient changes", () => {
    const vinegarOptions = getRecipeMeasurementUnitOptions("galoon").map((unit) => unit.code);
    const flourOptions = getRecipeMeasurementUnitOptions("kg").map((unit) => unit.code);
    expect(vinegarOptions).not.toEqual(flourOptions);
    expect(vinegarOptions).toEqual(["L", "ml", "cup", "tbsp", "tsp", "galoon"]);
    expect(flourOptions).toEqual(["kg", "g", "mg"]);
  });

  it("does not add a legacy suffix to any filtered option label", () => {
    const options = [
      ...getRecipeMeasurementUnitOptions("galoon"),
      ...getRecipeMeasurementUnitOptions("tray", getIngredientConversionRules({ name: "Egg", unit: "tray" })),
      ...getRecipeMeasurementUnitOptions("packs"),
      ...getRecipeMeasurementUnitOptions("box"),
      ...getRecipeMeasurementUnitOptions("bucket"),
    ];
    expect(options.every((unit) => !unit.label.includes("(legacy stock unit)"))).toBe(true);
    expect(options.filter((unit) => ["galoon", "galloon", "pcs", "packs", "box", "bucket", "tray"].includes(unit.code))
      .every((unit) => unit.label === unit.code)).toBe(true);
  });
});
