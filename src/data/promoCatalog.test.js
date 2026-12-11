import { describe, expect, it } from "vitest";
import { getVariantPricing, makeCatalogCartItem, normalizeCatalog, PROMOTIONS_ENABLED } from "./catalogService";

const itemId = "20000000-0000-4000-8000-000000000001";
const variantId = "21000000-0000-4000-8000-000000000001";

function rows(promoPrice = null) {
  return {
    categories: [{ category_id: "cat-1", category_name: "Meals", sort_order: 1 }],
    menuItems: [{ item_id: itemId, category_id: "cat-1", item_name: "Inasal", photo: null, is_available: true }],
    variants: [{ variant_id: variantId, item_id: itemId, variant_name: "Regular", price: 100, promo_price: promoPrice, is_available: true }],
  };
}

describe("promotional catalog pricing", () => {
  it("keeps promotions disabled by default", () => {
    expect(PROMOTIONS_ENABLED).toBe(false);
    expect(normalizeCatalog(rows(80)).items[0]).toMatchObject({ isPromo: false });
    expect(normalizeCatalog(rows(80)).items[0].variants[0]).toMatchObject({ price: 100, promoPrice: null });
  });

  it("keeps the promo column in the catalog row shape while the feature is disabled", () => {
    const catalog = normalizeCatalog(rows(80), { promotionsEnabled: false });
    expect(catalog.items[0].variants[0]).toHaveProperty("promo_price", 80);
  });

  it("ignores unavailable promotional columns while the feature is disabled", () => {
    const catalog = normalizeCatalog(rows(80), { promotionsEnabled: false });
    expect(catalog.items).toHaveLength(1);
    expect(catalog.items[0]).toMatchObject({ category: "Meals", isPromo: false });
    expect(catalog.items[0].variants[0]).toMatchObject({ price: 100, regularPrice: 100, promoPrice: null });
  });

  it("does not mark a product for Promos when promotion is disabled", () => {
    const catalog = normalizeCatalog(rows());
    expect(catalog.items[0].isPromo).toBe(false);
    expect(catalog.items[0].variants[0].price).toBe(100);
  });

  it("keeps a promoted product in its original category while marking it for Promos", () => {
    const catalog = normalizeCatalog(rows(80), { promotionsEnabled: true });
    expect(catalog.items).toHaveLength(1);
    expect(catalog.items[0]).toMatchObject({ category: "Meals", isPromo: true });
    expect(catalog.items[0].variants[0]).toMatchObject({
      regularPrice: 100,
      promoPrice: 80,
      price: 80,
      isPromo: true,
    });
  });

  it("restores regular pricing when a promotion is disabled", () => {
    expect(getVariantPricing({ regularPrice: 100, promoPrice: 80 }, false)).toEqual({
      regularPrice: 100,
      promoPrice: null,
      isPromo: false,
      price: 100,
    });
  });

  it("uses the effective promotional price and preserves the regular comparison price in the cart", () => {
    const product = normalizeCatalog(rows(80), { promotionsEnabled: false }).items[0];
    const promotedProduct = normalizeCatalog(rows(80), { promotionsEnabled: true }).items[0];
    const cartItem = makeCatalogCartItem(promotedProduct, { variantId }, { promotionsEnabled: true });
    expect(cartItem).toMatchObject({
      basePrice: 80,
      regularBasePrice: 100,
      promotionalBasePrice: 80,
      promotionApplied: true,
      regularUnitPrice: 100,
      finalUnitPrice: 80,
    });
    expect(product.variants[0].price).toBe(100);
  });
});
