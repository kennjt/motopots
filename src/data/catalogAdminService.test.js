import { beforeEach, describe, expect, it, vi } from "vitest";

const { supabaseMock, storageMock } = vi.hoisted(() => ({
  storageMock: {
    from: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
  },
  supabaseMock: {
    rpc: vi.fn(),
    from: vi.fn(),
    storage: { from: vi.fn() },
  },
}));

vi.mock("../utils/supabase", () => ({ supabase: supabaseMock }));
vi.mock("./catalogService", () => ({
  loadCatalogForStaff: vi.fn(),
  PROMOTIONS_ENABLED: false,
}));

const {
  buildPromotionPayload,
  buildOptionGroups,
  canManagePromotions,
  createCatalogCategory,
  deleteCatalogProduct,
  getPromotionEditorState,
  isDuplicateCategoryError,
  saveCatalogProduct,
  toCatalogEditorVariants,
  updateCatalogProductAvailability,
  validatePromotionalPrice,
} = await import("./catalogAdminService");

function queryChain(result = { data: null, error: null, count: 0 }) {
  const chain = {};
  ["update", "select", "eq", "in", "insert", "delete", "single"].forEach((method) => {
    chain[method] = vi.fn(() => chain);
  });
  chain.then = (resolve) => Promise.resolve(result).then(resolve);
  return chain;
}

const existingProduct = {
  itemId: "10000000-0000-4000-8000-000000000001",
  categoryId: "30000000-0000-4000-8000-000000000001",
  name: "Rice Meal",
  description: "Meal",
  photo: "10000000-0000-4000-8000-000000000001/old.png",
  available: true,
  variants: [{ id: "20000000-0000-4000-8000-000000000001", label: "Regular", price: 100 }],
  originalVariants: [{ id: "20000000-0000-4000-8000-000000000001", label: "Regular", price: 100 }, { id: "20000000-0000-4000-8000-000000000002", label: "Large", price: 120 }],
  optionGroups: [{ id: "40000000-0000-4000-8000-000000000001", name: "Add-ons", selectionType: "MULTIPLE", minSelections: 0, maxSelections: null, options: [{ id: "50000000-0000-4000-8000-000000000001", label: "Egg", price: 15 }] }],
  addOns: [],
  flavors: [],
};

const regularFriesGroups = [
  {
    id: "40000000-0000-4000-8000-000000000003",
    name: "Choose Flavor",
    selectionType: "SINGLE",
    options: [
      { id: "50000000-0000-4000-8000-000000000006", label: "Barbeque", price: 0 },
      { id: "50000000-0000-4000-8000-000000000007", label: "Cheese", price: 0 },
    ],
  },
  {
    id: "70000000-0000-4000-8000-000000000001",
    name: "Add-ons",
    selectionType: "MULTIPLE",
    options: [{ id: "80000000-0000-4000-8000-000000000001", label: "Barbeque", price: 0 }],
  },
  {
    id: "70000000-0000-4000-8000-000000000002",
    name: "Add-ons",
    selectionType: "MULTIPLE",
    options: [{ id: "80000000-0000-4000-8000-000000000002", label: "Cheese", price: 0 }],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  supabaseMock.rpc.mockResolvedValue({ data: existingProduct.itemId, error: null });
  supabaseMock.storage.from.mockReturnValue(storageMock);
  storageMock.upload.mockResolvedValue({ error: null });
  storageMock.remove.mockResolvedValue({ error: null });
  supabaseMock.from.mockReturnValue(queryChain({ data: null, error: null, count: 1 }));
});

describe("catalog administration persistence", () => {
  it("updates only menu-item availability by UUID", async () => {
    const chain = queryChain({
      data: { item_id: existingProduct.itemId, is_available: true },
      error: null,
    });
    supabaseMock.from.mockReturnValue(chain);

    await expect(updateCatalogProductAvailability(existingProduct, true)).resolves.toEqual({
      item_id: existingProduct.itemId,
      is_available: true,
    });
    expect(supabaseMock.from).toHaveBeenCalledWith("menu_item");
    expect(chain.update).toHaveBeenCalledWith({ is_available: true });
    expect(chain.eq).toHaveBeenCalledWith("item_id", existingProduct.itemId);
    expect(chain.select).toHaveBeenCalledWith("item_id, is_available");
  });

  it("preserves existing option groups instead of serializing flattened add-ons into each group", () => {
    const groups = buildOptionGroups({
      optionGroups: [
        { id: "40000000-0000-4000-8000-000000000001", name: "Add-ons", selectionType: "MULTIPLE", options: [{ id: "50000000-0000-4000-8000-000000000001", label: "Egg", price: 15 }] },
        { id: "40000000-0000-4000-8000-000000000002", name: "Add-ons", selectionType: "MULTIPLE", options: [{ id: "50000000-0000-4000-8000-000000000002", label: "Cheese", price: 10 }] },
      ],
      addOns: [
        { id: "50000000-0000-4000-8000-000000000001", label: "Egg", price: 15 },
        { id: "50000000-0000-4000-8000-000000000002", label: "Cheese", price: 10 },
      ],
    });

    expect(groups).toHaveLength(2);
    expect(groups.map((group) => group.options.map((option) => option.id))).toEqual([
      ["50000000-0000-4000-8000-000000000001"],
      ["50000000-0000-4000-8000-000000000002"],
    ]);
  });

  it("allows Regular Fries' unchanged duplicate groups and preserves every database ID", async () => {
    await saveCatalogProduct({
      ...existingProduct,
      itemId: "20000000-0000-4000-8000-000000000007",
      name: "Regular Fries",
      variants: [{ id: "30000000-0000-4000-8000-000000000018", label: "Regular", price: 55 }],
      originalVariants: [{ id: "30000000-0000-4000-8000-000000000018", label: "Regular", price: 55 }],
      optionGroups: regularFriesGroups,
      originalOptionGroups: regularFriesGroups,
      addOns: regularFriesGroups.slice(1).flatMap((group) => group.options.map((option) => ({ ...option, price: 0 }))),
      flavors: [],
    });

    const payloadGroups = supabaseMock.rpc.mock.calls[0][1].p_option_groups;
    expect(payloadGroups.map((group) => group.id)).toEqual(regularFriesGroups.map((group) => group.id));
    expect(payloadGroups.flatMap((group) => group.options.map((option) => option.id))).toEqual(
      regularFriesGroups.flatMap((group) => group.options.map((option) => option.id)),
    );
  });

  it("rejects a newly added group that conflicts with an existing name", async () => {
    const originalGroups = [regularFriesGroups[1]];
    await expect(saveCatalogProduct({
      ...existingProduct,
      optionGroups: [...originalGroups, { id: null, name: " Add-ons ", selectionType: "MULTIPLE", options: [] }],
      originalOptionGroups: originalGroups,
    })).rejects.toThrow("Option group names contains duplicates");
  });

  it("rejects renaming an existing group to another existing group's name", async () => {
    const originalGroups = [
      { ...regularFriesGroups[1], name: "Add-ons" },
      { ...regularFriesGroups[2], name: "Sauces" },
    ];
    await expect(saveCatalogProduct({
      ...existingProduct,
      optionGroups: [
        { ...originalGroups[0], name: "Sauces" },
        originalGroups[1],
      ],
      originalOptionGroups: originalGroups,
    })).rejects.toThrow("Option group names contains duplicates");
  });

  it("rejects duplicate group names for a new product", async () => {
    await expect(saveCatalogProduct({
      ...existingProduct,
      itemId: null,
      variants: [{ id: null, label: "Regular", price: 55 }],
      originalVariants: [],
      originalOptionGroups: [],
      optionGroups: [
        { id: null, name: "Add-ons", selectionType: "MULTIPLE", options: [] },
        { id: null, name: " add-ONS ", selectionType: "MULTIPLE", options: [] },
      ],
    })).rejects.toThrow("Option group names contains duplicates");
  });

  it("rejects duplicate option-group names after whitespace/case normalization", async () => {
    const originalGroups = [
      { id: "40000000-0000-4000-8000-000000000001", name: "Add-ons", selectionType: "MULTIPLE", options: [] },
    ];
    const duplicateGroups = [
      originalGroups[0],
      { id: null, name: " add-ONS ", selectionType: "MULTIPLE", options: [] },
    ];
    await expect(saveCatalogProduct({
      ...existingProduct,
      optionGroups: duplicateGroups,
      originalOptionGroups: originalGroups,
      addOns: [],
      flavors: [],
    })).rejects.toThrow("Option group names contains duplicates.");
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
  });

  it("deletes by the authoritative menu item UUID and requires database confirmation", async () => {
    await expect(deleteCatalogProduct(existingProduct)).resolves.toBe(existingProduct.itemId);
    expect(supabaseMock.rpc).toHaveBeenCalledWith("delete_menu_catalog_item", {
      p_item_id: existingProduct.itemId,
    });

    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(deleteCatalogProduct(existingProduct)).rejects.toThrow(
      "did not confirm deletion",
    );
  });

  it("loads existing promotional prices into the editor and clears disabled prices", () => {
    expect(toCatalogEditorVariants([
      { id: "variant-1", label: "Regular", regularPrice: 100, promoPrice: 80 },
      { id: "variant-2", label: "Large", price: 120, promoPrice: null },
    ])).toEqual([
      { id: "variant-1", label: "Regular", regularPrice: 100, promoPrice: "80", price: "100" },
      { id: "variant-2", label: "Large", price: "120", promoPrice: "" },
    ]);
  });

  it("allows promotion controls only for Owners", async () => {
    expect(canManagePromotions("owner")).toBe(true);
    expect(canManagePromotions("staff")).toBe(false);
    expect(canManagePromotions("customer")).toBe(false);
  });

  it("shows isolated promotion controls only for an Owner when enabled", () => {
    expect(getPromotionEditorState("owner", true)).toEqual({ canManage: true, showControls: true });
    expect(getPromotionEditorState("staff", true)).toEqual({ canManage: false, showControls: false });
    expect(getPromotionEditorState("owner", false)).toEqual({ canManage: true, showControls: false });
  });

  it("validates enabled promotional prices against the regular price", () => {
    expect(validatePromotionalPrice(80, 100)).toBe(80);
    expect(validatePromotionalPrice(null, 100)).toBeNull();
    expect(() => validatePromotionalPrice(0, 100)).toThrow("greater than zero and lower than the regular price");
    expect(() => validatePromotionalPrice(100, 100)).toThrow("greater than zero and lower than the regular price");
  });

  it("builds owner promotion updates with per-variant enable and disable values", () => {
    expect(buildPromotionPayload({
      variants: [
        { id: existingProduct.variants[0].id, label: "Regular", promoPrice: 80 },
        { id: existingProduct.originalVariants[1].id, label: "Large", promoPrice: "" },
      ],
    }, existingProduct.originalVariants)).toEqual([
      { variantId: existingProduct.variants[0].id, variantName: "Regular", promoPrice: 80 },
      { variantId: existingProduct.originalVariants[1].id, variantName: "Large", promoPrice: null },
    ]);
  });

  it("normalizes duplicate category conflicts without creating another record", async () => {
    expect(isDuplicateCategoryError({ code: "23505", message: 'duplicate key value violates unique constraint "category_category_name_key"' })).toBe(true);
    supabaseMock.from.mockReturnValue(queryChain({ data: null, error: { code: "23505", message: "duplicate key value violates unique constraint category_category_name_key" } }));

    await expect(createCatalogCategory("Puto Bumbong")).rejects.toThrow(
      "A category with that name already exists.",
    );
    expect(supabaseMock.from).toHaveBeenCalledWith("category");
  });

  it("sends one atomic RPC payload and archives removed children", async () => {
    await saveCatalogProduct(existingProduct);

    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1);
    const payload = supabaseMock.rpc.mock.calls[0][1];
    expect(payload.p_item_id).toBe(existingProduct.itemId);
    expect(payload.p_variant_ids_to_archive).toEqual([existingProduct.originalVariants[1].id]);
    expect(payload.p_option_ids_to_archive).toEqual([]);
    expect(supabaseMock.rpc.mock.calls[0][0]).toBe("save_menu_catalog_item");
  });

  it("cleans up a newly uploaded image when the atomic save is rejected", async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: "Owner authorization failed" } });
    const file = { type: "image/png", size: 10, name: "new.png" };

    await expect(saveCatalogProduct(existingProduct, { imageFile: file })).rejects.toThrow("Owner authorization failed");
    expect(storageMock.remove).toHaveBeenCalledWith([expect.stringContaining("new.png")]);
  });

  it("does not remove a shared old image path", async () => {
    supabaseMock.from.mockReturnValue(queryChain({ data: null, error: null, count: 2 }));
    await saveCatalogProduct({ ...existingProduct, photo: "shared/image.png" }, { imageFile: { type: "image/png", size: 10, name: "new.png" } });
    expect(storageMock.remove).not.toHaveBeenCalledWith(["shared/image.png"]);
  });

  it("archives every option from an entirely removed original group", async () => {
    const removedGroup = {
      id: "40000000-0000-4000-8000-000000000002",
      name: "Sauces",
      selectionType: "SINGLE",
      minSelections: 0,
      maxSelections: 1,
      options: [{ id: "50000000-0000-4000-8000-000000000002", label: "Spicy", price: 5 }],
    };
    await saveCatalogProduct({
      ...existingProduct,
      originalOptionGroups: [...existingProduct.optionGroups, removedGroup],
    });

    expect(supabaseMock.rpc.mock.calls[0][1].p_option_ids_to_archive).toEqual([
      removedGroup.options[0].id,
    ]);
    expect(supabaseMock.rpc.mock.calls[0][1].p_option_groups[0].options[0].id).toBe(
      existingProduct.optionGroups[0].options[0].id,
    );
  });

  it("preserves an existing add-on UUID even when the editor supplies a legacy text id", async () => {
    await saveCatalogProduct({
      ...existingProduct,
      addOns: [{ id: "egg", label: "Egg", price: 15 }],
    });

    const addOn = supabaseMock.rpc.mock.calls[0][1].p_option_groups[0].options[0];
    expect(addOn.id).toBe(existingProduct.optionGroups[0].options[0].id);
  });

  it("inserts one new variant without inventing a variant UUID", async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: "10000000-0000-4000-8000-000000000099", error: null });

    await saveCatalogProduct({
      ...existingProduct,
      itemId: null,
      photo: null,
      variants: [{ id: null, label: "Regular", price: 100 }],
      originalVariants: [],
      optionGroups: [],
      originalOptionGroups: [],
    });

    const payload = supabaseMock.rpc.mock.calls[0][1];
    expect(payload.p_item_id).toBeNull();
    expect(payload.p_variants).toEqual([{ id: null, name: "Regular", price: 100, available: true }]);
  });

  it("inserts multiple new variants with null IDs", async () => {
    await saveCatalogProduct({
      ...existingProduct,
      itemId: null,
      photo: null,
      variants: [
        { id: null, label: "Regular", price: 100 },
        { id: null, label: "Large", price: 120 },
      ],
      originalVariants: [],
      optionGroups: [],
      originalOptionGroups: [],
    });

    expect(supabaseMock.rpc.mock.calls[0][1].p_variants.map((variant) => variant.id)).toEqual([null, null]);
  });

  it("preserves existing variant UUIDs while adding a new variant", async () => {
    await saveCatalogProduct({
      ...existingProduct,
      variants: [
        { ...existingProduct.variants[0], price: 105 },
        { id: null, label: "Large", price: 120 },
      ],
      originalVariants: [existingProduct.originalVariants[0]],
    });

    expect(supabaseMock.rpc.mock.calls[0][1].p_variants.map((variant) => variant.id)).toEqual([
      existingProduct.variants[0].id,
      null,
    ]);
  });

  it("rejects a non-UUID ID that is not an existing variant", async () => {
    await expect(saveCatalogProduct({
      ...existingProduct,
      variants: [{ id: "client-only-id", label: "Regular", price: 100 }],
      originalVariants: [existingProduct.variants[0]],
    })).rejects.toThrow("New variants must omit a database ID");
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
  });

  it("rejects an invalid UUID on an existing variant", async () => {
    await expect(saveCatalogProduct({
      ...existingProduct,
      variants: [{ id: "not-a-uuid", label: "Regular", price: 100 }],
      originalVariants: [{ id: "not-a-uuid", label: "Regular", price: 100 }],
    })).rejects.toThrow("Variant ID must be a valid UUID");
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid identifiers and duplicate names before uploading or calling the RPC", async () => {
    await expect(saveCatalogProduct({
      ...existingProduct,
      categoryId: "not-a-uuid",
    })).rejects.toThrow("Category ID must be a valid UUID");
    await expect(saveCatalogProduct({
      ...existingProduct,
      variants: [
        { id: null, label: "Regular", price: 100 },
        { id: null, label: "regular", price: 110 },
      ],
    })).rejects.toThrow("Variant names contains duplicates");
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
    expect(storageMock.upload).not.toHaveBeenCalled();
  });

  it("does not send unfinished promotional pricing to the production RPC", async () => {
    await expect(saveCatalogProduct({
      ...existingProduct,
      variants: [{ ...existingProduct.variants[0], promoPrice: 100 }],
    })).resolves.toMatchObject({ itemId: existingProduct.itemId });
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1);
  });

  it("saves enabled and disabled variant promotions through the owner RPC", async () => {
    supabaseMock.rpc
      .mockResolvedValueOnce({ data: existingProduct.itemId, error: null })
      .mockResolvedValueOnce({ data: null, error: null });

    await saveCatalogProduct({
      ...existingProduct,
      variants: [
        { ...existingProduct.variants[0], promoPrice: 80 },
        { ...existingProduct.originalVariants[1], promoPrice: "" },
      ],
    }, { promotionsEnabled: true });

    expect(supabaseMock.rpc).toHaveBeenCalledTimes(2);
    expect(supabaseMock.rpc.mock.calls[1]).toEqual([
      "set_menu_item_promotions",
      {
        p_item_id: existingProduct.itemId,
        p_variants: [
          { variantId: existingProduct.variants[0].id, variantName: "Regular", promoPrice: 80 },
          { variantId: existingProduct.originalVariants[1].id, variantName: "Large", promoPrice: null },
        ],
      },
    ]);
  });

  it("rejects invalid promotional pricing before any RPC call", async () => {
    await expect(saveCatalogProduct({
      ...existingProduct,
      variants: [{ ...existingProduct.variants[0], promoPrice: 100 }],
    }, { promotionsEnabled: true })).rejects.toThrow("greater than zero and lower than the regular price");
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
  });

  it("surfaces promotion RPC failures without reporting success", async () => {
    supabaseMock.rpc
      .mockResolvedValueOnce({ data: existingProduct.itemId, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "Promotion RPC failed" } });

    await expect(saveCatalogProduct({
      ...existingProduct,
      variants: [{ ...existingProduct.variants[0], promoPrice: 80 }],
    }, { promotionsEnabled: true })).rejects.toThrow("Unable to save promotional prices: Promotion RPC failed");
  });

  it("surfaces an RPC rejection for an invalid child without hiding the transaction failure", async () => {
    supabaseMock.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Option does not belong to this menu item." },
    });

    await expect(saveCatalogProduct(existingProduct)).rejects.toThrow(
      "Option does not belong to this menu item.",
    );
  });
});
