// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authMock, loadCatalogMock, rpcMock, showErrorMock, showSuccessMock, supabaseMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  loadCatalogMock: vi.fn(),
  rpcMock: vi.fn(),
  showErrorMock: vi.fn(),
  showSuccessMock: vi.fn(),
  supabaseMock: {
    from: vi.fn(),
    rpc: vi.fn(),
    storage: { from: vi.fn() },
  },
}));

vi.mock("../../auth/employeeAuthContext", () => ({ useEmployeeAuth: authMock }));
vi.mock("../../utils/supabase", () => ({ supabase: supabaseMock }));
vi.mock("../../utils/swal", () => ({
  showConfirm: vi.fn(),
  showError: showErrorMock,
  showSuccess: showSuccessMock,
}));
vi.mock("../../data/catalogService", () => ({
  loadCatalogForStaff: loadCatalogMock,
  PROMOTIONS_ENABLED: false,
}));

const { default: AdminMenuCatalog } = await import("./AdminMenuCatalog");

const itemId = "20000000-0000-4000-8000-000000000007";
const firstVariantId = "20000000-0000-4000-8000-000000000001";
const secondVariantId = "20000000-0000-4000-8000-000000000002";
const categoryId = "30000000-0000-4000-8000-000000000001";

function makeCatalog() {
  return {
    categories: [{ id: categoryId, name: "Meals" }],
    items: [{
      id: itemId,
      itemId,
      categoryId,
      name: "Regular Fries",
      description: "A test meal",
      photo: null,
      category: "Takoyaki",
      available: true,
      variants: [
        { id: firstVariantId, label: "Regular", price: 100, regularPrice: 100, promoPrice: 80, isPromo: true, available: true },
        { id: secondVariantId, label: "Large", price: 120, regularPrice: 120, promoPrice: null, isPromo: false, available: true },
      ],
      optionGroups: [],
      flavors: [],
      addOns: [],
    }],
  };
}

let currentCatalog;
let rpcCalls;
let promotionRpcError;

function installMockRpc() {
  rpcMock.mockImplementation(async (name, payload) => {
    rpcCalls.push({ name, payload });
    if (name === "set_menu_item_promotions") {
      if (promotionRpcError) return { data: null, error: { message: promotionRpcError } };
      const item = currentCatalog.items[0];
      item.variants = item.variants.map((variant) => {
        const update = payload.p_variants.find((entry) => entry.variantId === variant.id);
        const promoPrice = update?.promoPrice ?? null;
        return { ...variant, promoPrice, isPromo: promoPrice != null, price: promoPrice ?? variant.regularPrice };
      });
      return { data: null, error: null };
    }
    if (name === "save_menu_catalog_item") {
      const item = currentCatalog.items[0];
      item.variants = payload.p_variants.map((variant) => {
        const existing = item.variants.find((entry) => entry.id === variant.id);
        return {
          ...existing,
          id: variant.id,
          label: variant.name,
          regularPrice: variant.price,
          price: variant.price,
        };
      });
      return { data: itemId, error: null };
    }
    return { data: null, error: null };
  });
  supabaseMock.rpc.mockImplementation(rpcMock);
}

function installAvailabilityQuery(result = { item_id: itemId, is_available: true }, error = null) {
  const chain = {};
  ["update", "eq", "select"].forEach((method) => {
    chain[method] = vi.fn(() => chain);
  });
  chain.single = vi.fn(async () => {
    if (result?.is_available != null) currentCatalog.items[0].available = result.is_available;
    return { data: result, error };
  });
  supabaseMock.from.mockReturnValue(chain);
  return chain;
}

async function renderCatalog(role = "owner") {
  authMock.mockReturnValue({ role });
  render(<AdminMenuCatalog showHeading={false} promotionsEnabled />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy());
}

async function openEditor() {
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "Edit Product" })).toBeTruthy());
}

function editorVariants() {
  return screen.getAllByPlaceholderText("Promo price");
}

beforeEach(() => {
  currentCatalog = makeCatalog();
  rpcCalls = [];
  promotionRpcError = null;
  vi.clearAllMocks();
  loadCatalogMock.mockImplementation(async () => currentCatalog);
  installMockRpc();
});

afterEach(() => {
  cleanup();
});

describe("AdminMenuCatalog promotional component", () => {
  it("makes an unavailable product available without submitting its option groups", async () => {
    currentCatalog.items[0].available = false;
    await renderCatalog("owner");
    const chain = installAvailabilityQuery();

    fireEvent.click(screen.getByRole("button", { name: "Unavailable" }));

    await waitFor(() => expect(showSuccessMock).toHaveBeenCalledWith("Product is now available!"));
    expect(screen.getByRole("button", { name: "Available" })).toBeTruthy();
    expect(chain.update).toHaveBeenCalledWith({ is_available: true });
    expect(chain.eq).toHaveBeenCalledWith("item_id", itemId);
    expect(rpcCalls).toEqual([]);
  });

  it("retains the catalog and reports failed availability updates", async () => {
    currentCatalog.items[0].available = false;
    await renderCatalog("owner");
    installAvailabilityQuery(null, { message: "RLS denied" });

    fireEvent.click(screen.getByRole("button", { name: "Unavailable" }));

    await waitFor(() => expect(showErrorMock).toHaveBeenCalled());
    expect(showErrorMock.mock.calls.at(-1)[0]).toBe("Catalog availability update failed");
    expect(showErrorMock.mock.calls.at(-1)[1]).toContain("RLS denied");
    expect(rpcCalls).toEqual([]);
  });

  it("renders Owner promotion controls and loads existing promo prices", async () => {
    await renderCatalog("owner");
    await openEditor();

    expect(editorVariants()).toHaveLength(2);
    expect(editorVariants()[0].value).toBe("80");
    expect(editorVariants()[1].value).toBe("");
  });

  it("does not expose or use promotion controls for Staff", async () => {
    await renderCatalog("staff");
    expect(screen.queryByPlaceholderText("Promo price")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("heading", { name: "Edit Product" })).toBeNull();
    expect(rpcCalls).toEqual([]);
  });

  it("enables and disables promotions per variant with the correct RPC payload", async () => {
    await renderCatalog("owner");
    await openEditor();

    fireEvent.change(editorVariants()[0], { target: { value: "75" } });
    fireEvent.change(editorVariants()[1], { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(showSuccessMock).toHaveBeenCalled());
    expect(rpcCalls.find((call) => call.name === "set_menu_item_promotions")).toEqual({
      name: "set_menu_item_promotions",
      payload: {
        p_item_id: itemId,
        p_variants: [
          { variantId: firstVariantId, variantName: "Regular", promoPrice: 75 },
          { variantId: secondVariantId, variantName: "Large", promoPrice: null },
        ],
      },
    });

    await openEditor();
    expect(editorVariants()[0].value).toBe("75");
    expect(editorVariants()[1].value).toBe("");

    fireEvent.change(editorVariants()[0], { target: { value: "" } });
    fireEvent.change(editorVariants()[1], { target: { value: "110" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(showSuccessMock).toHaveBeenCalledTimes(2));

    const promotionCalls = rpcCalls.filter((call) => call.name === "set_menu_item_promotions");
    expect(promotionCalls[1].payload.p_variants).toEqual([
      { variantId: firstVariantId, variantName: "Regular", promoPrice: null },
      { variantId: secondVariantId, variantName: "Large", promoPrice: 110 },
    ]);

    await openEditor();
    expect(editorVariants()[0].value).toBe("");
    expect(editorVariants()[1].value).toBe("110");
  });

  it("rejects invalid discounted prices before calling the RPC", async () => {
    await renderCatalog("owner");
    await openEditor();
    fireEvent.change(editorVariants()[0], { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(showErrorMock).toHaveBeenCalled());
    expect(showErrorMock.mock.calls.at(-1)[1]).toContain("greater than zero and lower than the regular price");
    expect(rpcCalls).toEqual([]);
    expect(showSuccessMock).not.toHaveBeenCalled();
  });

  it("shows RPC failures without false success feedback", async () => {
    promotionRpcError = "Mock promotion RPC failed";
    await renderCatalog("owner");
    await openEditor();
    fireEvent.change(editorVariants()[0], { target: { value: "75" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(showErrorMock).toHaveBeenCalled());
    expect(showErrorMock.mock.calls.at(-1)[1]).toContain("Mock promotion RPC failed");
    expect(showSuccessMock).not.toHaveBeenCalled();
  });

  it("preserves ordinary catalog editing alongside promotion fields", async () => {
    await renderCatalog("owner");
    await openEditor();

    const nameInput = screen.getByRole("textbox", { name: "Product Name" });
    fireEvent.change(nameInput, { target: { value: "Updated Rice Meal" } });
    fireEvent.change(screen.getAllByRole("spinbutton", { name: /Regular price/ })[0], { target: { value: "105" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(showSuccessMock).toHaveBeenCalled());
    const catalogCall = rpcCalls.find((call) => call.name === "save_menu_catalog_item");
    expect(catalogCall.payload.p_item_name).toBe("Updated Rice Meal");
    expect(catalogCall.payload.p_variants[0]).toMatchObject({ id: firstVariantId, name: "Regular", price: 105 });
  });
});
