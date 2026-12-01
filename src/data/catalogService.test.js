import { describe, expect, it, vi } from "vitest";

const storageMock = vi.hoisted(() => ({ getPublicUrl: vi.fn() }));

vi.mock("../utils/customerSupabase", () => ({
  customerSupabase: {
    storage: { from: vi.fn(() => storageMock) },
  },
}));
vi.mock("../utils/supabase", () => ({ supabase: {} }));

import { normalizeCatalog } from "./catalogService";

describe("normalizeCatalog image associations", () => {
  it("keeps categories with null descriptions and no products", () => {
    const catalog = normalizeCatalog({
      categories: [
        { category_id: "cat-empty", category_name: "Puto Bumbong", description: null, sort_order: 0 },
      ],
      menuItems: [],
    });

    expect(catalog.categories).toEqual([
      expect.objectContaining({
        id: "cat-empty",
        name: "Puto Bumbong",
        description: null,
        sortOrder: 0,
      }),
    ]);
  });

  it("maps all confirmed production UUIDs to the correct bundled images when photos are null", () => {
    const products = [
      ["20000000-0000-4000-8000-000000000002", "Bacolod Chicken Inasal Platter", "inasalplatter"],
      ["20000000-0000-4000-8000-000000000004", "Cheese Bomb", "cheesebomb"],
      ["20000000-0000-4000-8000-000000000010", "Cheesy Halo-Halo", "cheesyhalohalo"],
      ["20000000-0000-4000-8000-000000000001", "Inasal", "Inasal"],
      ["20000000-0000-4000-8000-000000000011", "Mais Con Yelo", "maisconyelo"],
      ["20000000-0000-4000-8000-000000000007", "Regular Fries", "fries"],
      ["20000000-0000-4000-8000-000000000009", "Saging Con Yelo", "sagingconyelo"],
      ["20000000-0000-4000-8000-000000000008", "Special Halo-Halo", "Special Halo Halo"],
      ["20000000-0000-4000-8000-000000000005", "Tako Canton", "takocanton"],
      ["20000000-0000-4000-8000-000000000006", "Tako Fries", "takofries"],
      ["20000000-0000-4000-8000-000000000003", "Takoyaki", "octobits"],
    ];
    const catalog = normalizeCatalog({
      menuItems: products.map(([item_id, item_name]) => ({ item_id, item_name, photo: null, is_available: true })),
    });

    products.forEach(([, name, imageName]) => {
      expect(catalog.items.find((item) => item.name === name)?.image).toEqual(
        expect.stringContaining(imageName.replaceAll(" ", "%20")),
      );
    });
  });

  it("uses a populated photo path through the menu-images Storage URL", () => {
    storageMock.getPublicUrl.mockReturnValue({ data: { publicUrl: "https://storage.example/menu-images/menu-items/regular-fries.png" } });

    const catalog = normalizeCatalog({
      menuItems: [{
        item_id: "20000000-0000-4000-8000-000000000007",
        item_name: "Regular Fries",
        photo: "menu-items/regular-fries.png",
        is_available: true,
      }],
    });

    expect(catalog.items[0]).toMatchObject({
      image: "https://storage.example/menu-images/menu-items/regular-fries.png",
      imageSource: "storage",
      unresolvedPhoto: null,
    });
    expect(storageMock.getPublicUrl).toHaveBeenCalledWith("menu-items/regular-fries.png");
  });
});
