// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadPublicCatalog } = vi.hoisted(() => ({
  loadPublicCatalog: vi.fn(),
}));

vi.mock("../data/catalogService", () => ({ loadPublicCatalog }));

import {
  CustomerCatalogProvider,
} from "./CustomerCatalogProvider";
import { useCustomerCatalog } from "./customerCatalogContext";

function CatalogConsumer() {
  const { catalogItems, catalogLoading } = useCustomerCatalog();
  return (
    <>
      <Link to="/customer/menu">Menu section</Link>
      <Link to="/customer/profile">Profile section</Link>
      <p>{catalogLoading ? "Loading" : catalogItems.map((item) => item.name).join(", ")}</p>
    </>
  );
}

describe("CustomerCatalogProvider", () => {
  beforeEach(() => {
    loadPublicCatalog.mockReset();
    loadPublicCatalog.mockResolvedValue({
      items: [{ id: "dish-1", name: "Takoyaki" }],
      categories: [],
    });
  });

  it("loads once and retains menu data while customer sections change", async () => {
    render(
      <MemoryRouter initialEntries={["/customer"]}>
        <CustomerCatalogProvider>
          <CatalogConsumer />
        </CustomerCatalogProvider>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("Takoyaki")).toBeTruthy());
    fireEvent.click(screen.getByRole("link", { name: "Menu section" }));
    fireEvent.click(screen.getByRole("link", { name: "Profile section" }));

    expect(screen.getByText("Takoyaki")).toBeTruthy();
    expect(loadPublicCatalog).toHaveBeenCalledTimes(1);
  });
});
