export const MEASUREMENT_UNITS = [
  { code: "kg", label: "Kilogram (kg)", category: "weight", baseUnit: "g", toBaseFactor: 1000 },
  { code: "g", label: "Gram (g)", category: "weight", baseUnit: "g", toBaseFactor: 1 },
  { code: "mg", label: "Milligram (mg)", category: "weight", baseUnit: "g", toBaseFactor: 0.001 },
  { code: "L", label: "Liter (L)", category: "volume", baseUnit: "ml", toBaseFactor: 1000 },
  { code: "ml", label: "Milliliter (mL)", category: "volume", baseUnit: "ml", toBaseFactor: 1 },
  { code: "gal", label: "US gallon (gal)", category: "volume", baseUnit: "ml", toBaseFactor: 3785.411784 },
  { code: "qt", label: "US quart (qt)", category: "volume", baseUnit: "ml", toBaseFactor: 946.352946 },
  { code: "pt", label: "US pint (pt)", category: "volume", baseUnit: "ml", toBaseFactor: 473.176473 },
  { code: "cup", label: "Metric cup (cup)", category: "volume", baseUnit: "ml", toBaseFactor: 250 },
  { code: "tbsp", label: "Philippine tablespoon (tbsp)", category: "volume", baseUnit: "ml", toBaseFactor: 10 },
  { code: "tsp", label: "Teaspoon (tsp)", category: "volume", baseUnit: "ml", toBaseFactor: 5 },
  { code: "pc", label: "Piece (pc)", category: "count", baseUnit: "pc", toBaseFactor: 1 },
  { code: "piece", label: "Piece", category: "count", baseUnit: "pc", toBaseFactor: 1 },
  { code: "whole", label: "Whole", category: "count", baseUnit: "pc", toBaseFactor: 1 },
  { code: "slice", label: "Slice", category: "count", baseUnit: "slice", toBaseFactor: 1 },
  { code: "portion", label: "Portion", category: "count", baseUnit: "portion", toBaseFactor: 1 },
  { code: "scoop", label: "Scoop", category: "count", baseUnit: "scoop", toBaseFactor: 1 },
  { code: "pinch", label: "Pinch", category: "food_preparation", baseUnit: "pinch", toBaseFactor: 1 },
  { code: "dash", label: "Dash", category: "food_preparation", baseUnit: "dash", toBaseFactor: 1 },
  { code: "drop", label: "Drop", category: "food_preparation", baseUnit: "drop", toBaseFactor: 1 },
  { code: "pump", label: "Pump", category: "food_preparation", baseUnit: "pump", toBaseFactor: 1 },
  { code: "clove", label: "Clove", category: "food_preparation", baseUnit: "clove", toBaseFactor: 1 },
  { code: "stalk", label: "Stalk", category: "food_preparation", baseUnit: "stalk", toBaseFactor: 1 },
  { code: "bunch", label: "Bunch", category: "food_preparation", baseUnit: "bunch", toBaseFactor: 1 },
  { code: "sheet", label: "Sheet", category: "food_preparation", baseUnit: "sheet", toBaseFactor: 1 },
  { code: "stick", label: "Stick", category: "food_preparation", baseUnit: "stick", toBaseFactor: 1 },
  { code: "sachet", label: "Sachet", category: "packaging", baseUnit: "sachet", toBaseFactor: 1 },
  { code: "bottle", label: "Bottle", category: "packaging", baseUnit: "bottle", toBaseFactor: 1 },
  { code: "can", label: "Can", category: "packaging", baseUnit: "can", toBaseFactor: 1 },
  { code: "pouch", label: "Pouch", category: "packaging", baseUnit: "pouch", toBaseFactor: 1 },
  { code: "pack", label: "Pack", category: "packaging", baseUnit: "pack", toBaseFactor: 1 },
  { code: "box", label: "Box", category: "packaging", baseUnit: "box", toBaseFactor: 1 },
  { code: "tray", label: "Tray", category: "packaging", baseUnit: "tray", toBaseFactor: 1 },
];

const UNIT_BY_CODE = new Map(MEASUREMENT_UNITS.map((unit) => [unit.code, unit]));
const AUTOMATIC_CATEGORIES = new Set(["weight", "volume"]);
const RECIPE_VOLUME_CODES = new Set(["L", "ml", "cup", "tbsp", "tsp"]);
const LEGACY_UNIT_CATEGORIES = new Map([
  ["galoon", "volume"],
  ["galloon", "volume"],
  ["pcs", "count"],
  ["packs", "packaging"],
  ["box", "packaging"],
  ["bucket", "packaging"],
  ["tray", "packaging"],
]);
const LEGACY_UNIT_DEFINITIONS = new Map([
  ["galoon", { code: "galoon", category: "volume", baseUnit: "ml", toBaseFactor: 3785 }],
  ["galloon", { code: "galloon", category: "volume", baseUnit: "ml", toBaseFactor: 3785 }],
]);
const EGG_TRAY_CONVERSION_RULES = [
  { unitCode: "tray", baseUnit: "pc", toBaseFactor: 30 },
  { unitCode: "pcs", baseUnit: "pc", toBaseFactor: 1 },
];

export function getMeasurementUnit(code) {
  return UNIT_BY_CODE.get(String(code || "")) || null;
}

export function isControlledMeasurementUnit(code) {
  return Boolean(getMeasurementUnit(code));
}

export function isRecipeMeasurementUnit(code) {
  return Boolean(getMeasurementUnit(code) || LEGACY_UNIT_CATEGORIES.has(String(code || "")));
}

export function getMeasurementUnitCategory(code) {
  return getMeasurementUnit(code)?.category || LEGACY_UNIT_CATEGORIES.get(String(code || "")) || null;
}

export function getRecipeMeasurementUnitOptions(stockUnit, conversionRules = [], currentUnit = null) {
  const stockCategory = getMeasurementUnitCategory(stockUnit);
  const candidateCodes = new Set(MEASUREMENT_UNITS
    .filter((unit) => (!stockCategory || unit.category === stockCategory)
      && (stockCategory !== "volume" || RECIPE_VOLUME_CODES.has(unit.code)))
    .map((unit) => unit.code));
  if (stockUnit) candidateCodes.add(stockUnit);
  (conversionRules || []).forEach((rule) => {
    if (rule?.unitCode) candidateCodes.add(rule.unitCode);
  });
  if (currentUnit) candidateCodes.add(currentUnit);

  return [...candidateCodes]
    .filter((code) => convertQuantity(1, code, stockUnit, conversionRules).supported)
    .map((code) => {
      const unit = getMeasurementUnit(code);
      return unit && !LEGACY_UNIT_CATEGORIES.has(code)
        ? unit
        : { code, label: code };
    });
}

export function resolveRecipeMeasurementUnit(measurementUnit, stockUnit) {
  return measurementUnit ?? stockUnit ?? "";
}

export function getIngredientConversionRules(inventoryItem, conversionRules = []) {
  const rules = [...(conversionRules || [])];
  if (String(inventoryItem?.name || "").trim().toLowerCase() === "egg" && inventoryItem?.unit === "tray") {
    for (const rule of EGG_TRAY_CONVERSION_RULES) {
      if (!rules.some((existing) => existing.unitCode === rule.unitCode)) rules.push(rule);
    }
  }
  return rules;
}

function getUnitDefinition(code, conversionRules = []) {
  const fixed = getMeasurementUnit(code) || LEGACY_UNIT_DEFINITIONS.get(code);
  const custom = conversionRules.find((rule) => rule.unitCode === code);
  if (custom) {
    const base = getMeasurementUnit(custom.baseUnit);
    if (!base || !Number.isFinite(Number(custom.toBaseFactor)) || Number(custom.toBaseFactor) <= 0) return null;
    return {
      code,
      category: base.category,
      baseUnit: base.baseUnit,
      toBaseFactor: Number(custom.toBaseFactor) * base.toBaseFactor,
      explicit: true,
    };
  }
  return fixed ? { ...fixed, explicit: false } : null;
}

export function convertQuantity(quantity, fromUnit, toUnit, conversionRules = []) {
  const amount = Number(quantity);
  const from = String(fromUnit || "");
  const to = String(toUnit || "");
  if (!Number.isFinite(amount) || amount <= 0) return { supported: false, reason: "Quantity must be greater than zero." };
  if (!from || !to) return { supported: false, reason: "Both measurement units are required." };
  if (from === to) return { supported: true, quantity: amount, reason: "" };

  const fromDefinition = getUnitDefinition(from, conversionRules);
  const toDefinition = getUnitDefinition(to, conversionRules);
  if (!fromDefinition || !toDefinition) {
    return { supported: false, reason: "Configure an ingredient-specific conversion for these units." };
  }
  const sameBase = fromDefinition.baseUnit === toDefinition.baseUnit;
  const automatic = sameBase && fromDefinition.category === toDefinition.category
    && (AUTOMATIC_CATEGORIES.has(fromDefinition.category)
      || (fromDefinition.category === "count" && fromDefinition.baseUnit === "pc"));
  const explicit = sameBase && (fromDefinition.explicit || toDefinition.explicit);
  if (!automatic && !explicit) {
    return { supported: false, reason: "These units require an ingredient-specific conversion." };
  }
  return {
    supported: true,
    quantity: (amount * fromDefinition.toBaseFactor) / toDefinition.toBaseFactor,
    reason: "",
  };
}

export function formatMeasurementQuantity(value) {
  if (!Number.isFinite(Number(value))) return "";
  return Number(value).toLocaleString(undefined, { maximumFractionDigits: 6 });
}
