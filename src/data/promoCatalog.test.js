import { describe, expect, it } from "vitest";
import { makeCatalogCartItem, normalizeCatalog } from "./catalogService";

const itemId = "20000000-0000-4000-8000-000000000001";
const variantId = "21000000-0000-4000-8000-000000000001";

function rows(promoPrice = null) {
  return {
    categories: [{ category_id: "cat-1", category_name: "Meals", sort_order: 1 }],
    menuItems: [{ item_id: itemId, category_id: "cat-1", item_name: "Inasal", photo: null, is_available: true }],
    variants: [{ variant_id: variantId, item_id: itemId, variant_name: "Regular", price: 100, promo_price: promoPrice, is_available: true }],
  };
}

describe("database-backed promotional catalog pricing", () => {
  it("keeps one product in its original category while marking it for Promos", () => {
    const catalog = normalizeCatalog(rows(80));
    expect(catalog.items).toHaveLength(1);
    expect(catalog.items[0]).toMatchObject({ category: "Meals", isPromo: true });
    expect(catalog.items[0].variants[0]).toMatchObject({ price: 80, regularPrice: 100, promoPrice: 80 });
  });

  it("does not mark a product for Promos when promotion is disabled", () => {
    const catalog = normalizeCatalog(rows());
    expect(catalog.items[0].isPromo).toBe(false);
    expect(catalog.items[0].variants[0].price).toBe(100);
  });

  it("uses the effective promotional price in the cart while preserving the regular price", () => {
    const product = normalizeCatalog(rows(80)).items[0];
    const cartItem = makeCatalogCartItem(product, { variantId });
    expect(cartItem).toMatchObject({
      basePrice: 80,
      regularBasePrice: 100,
      promotionalBasePrice: 80,
      promotionApplied: true,
      finalUnitPrice: 80,
    });
  });
});
