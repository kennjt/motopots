import { describe, expect, it } from "vitest";
import { isCatalogItemAvailableForQuantity } from "./catalogService";

const item = (availableQuantity) => ({
  inventoryRequirements: [
    { requiredQuantity: 0.5, availableQuantity },
  ],
});

describe("inventory-aware catalog availability", () => {
  it("marks an item with no recipe ingredients as unavailable", () => {
    expect(isCatalogItemAvailableForQuantity({ inventoryRequirements: [] }, 1)).toBe(false);
  });

  it("allows a menu item when every ingredient is sufficient", () => {
    expect(isCatalogItemAvailableForQuantity(item(1), 1)).toBe(true);
  });

  it("marks an item unavailable when an ingredient is at zero stock", () => {
    expect(isCatalogItemAvailableForQuantity(item(0), 1)).toBe(false);
  });

  it("accounts for the requested serving quantity", () => {
    expect(isCatalogItemAvailableForQuantity(item(1), 2)).toBe(true);
    expect(isCatalogItemAvailableForQuantity(item(1), 3)).toBe(false);
  });

  it("restores availability after the ingredient is restocked", () => {
    expect(isCatalogItemAvailableForQuantity(item(0), 1)).toBe(false);
    expect(isCatalogItemAvailableForQuantity(item(0.5), 1)).toBe(true);
  });

  it("requires all recipe ingredients to be sufficient", () => {
    expect(isCatalogItemAvailableForQuantity({
      inventoryRequirements: [
        { requiredQuantity: 1, availableQuantity: 10 },
        { requiredQuantity: 2, availableQuantity: 1 },
      ],
    }, 1)).toBe(false);
  });
});
