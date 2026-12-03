import { useEffect, useMemo, useState } from "react";
import {
  getCatalogInventoryAvailabilityError,
  getCatalogSelectionError,
  isCatalogItemAvailableForQuantity,
  makeCatalogCartItem,
  PROMOTIONS_ENABLED,
} from "../../data/catalogService";
import { ImageWithSkeleton } from "../common/Skeleton";
import Reveal from "../common/Reveal";

const formatMoney = (value) => `₱${Number(value || 0).toFixed(2)}`;

function Menu({
  onAddToCart,
  cart = {},
  showAddToCart = false,
  browseMode = false,
  favoriteToEdit,
  onFavoriteEditHandled,
  catalogItems = [],
  catalogCategories = [],
  catalogLoading = false,
  catalogError = "",
  onRetryCatalog,
  search: externalSearch,
  onSearchChange,
}) {
  const [activeCategory, setActiveCategory] = useState("All");
  const [internalSearch, setInternalSearch] = useState("");
  const search = externalSearch ?? internalSearch;
  const updateSearch = onSearchChange || setInternalSearch;
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [selection, setSelection] = useState({ optionIds: [] });
  const categories = useMemo(
    () => [
      ...new Set([
        "All",
        ...(PROMOTIONS_ENABLED ? ["Promos"] : []),
        ...catalogCategories.map((category) => category.name),
      ]),
    ],
    [catalogCategories],
  );
  const filteredItems = catalogItems.filter(
    (item) =>
      item.available !== false &&
      (activeCategory === "All" ||
        (PROMOTIONS_ENABLED && activeCategory === "Promos"
          ? item.isPromo === true
          : item.category === activeCategory)) &&
      item.name.toLowerCase().includes(search.toLowerCase()),
  );

  useEffect(() => {
    if (!favoriteToEdit) return;
    const product = catalogItems.find(
      (item) =>
        item.itemId === favoriteToEdit.menuItemId ||
        item.legacyId === favoriteToEdit.productId ||
        item.id === favoriteToEdit.productId,
    );
    if (!product) return;
    const variant =
      product.variants.find((item) => item.id === favoriteToEdit.variantId) ||
      product.variants.find((item) => item.label === favoriteToEdit.variant);
    if (!variant) return;
    const addOns = favoriteToEdit.optionIds?.length
      ? favoriteToEdit.optionIds
      : (product.options || [])
          .filter((option) => (favoriteToEdit.addOns || []).includes(option.label))
          .map((option) => option.id);
    // This effect intentionally hydrates the existing customization modal from a saved order.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedProduct(product);
    setSelection({
      variantId: variant.id,
      optionIds: addOns,
      notes: favoriteToEdit.notes || "",
    });
    onFavoriteEditHandled?.();
  }, [catalogItems, favoriteToEdit, onFavoriteEditHandled]);

  const openProduct = (product) => {
    const first = product.variants.find((variant) => variant.available !== false);
    setSelectedProduct(product);
    setSelection({
      variantId: first?.id,
      optionIds: [],
      notes: "",
    });
  };
  const currentVariant = selectedProduct?.variants.find(
    (variant) => variant.id === selection.variantId,
  );
  const selectionError = selectedProduct
    ? getCatalogSelectionError(selectedProduct, selection)
    : null;
  const inventoryError = selectedProduct
    ? getCatalogInventoryAvailabilityError(selectedProduct)
    : null;
  const canAdd = Boolean(selectedProduct && !selectionError && !inventoryError);
  const selectedAddOnTotal = (selection.optionIds || []).reduce((sum, optionId) => {
    const option = (selectedProduct?.options || []).find((entry) => entry.id === optionId);
    return sum + Number(option?.price || 0);
  }, 0);

  const priceDisplay = (variant) => (
    <span className="font-heading shrink-0 font-bold text-[#F5F5F5]">
      {PROMOTIONS_ENABLED && variant.isPromo && (
        <span className="mr-1 text-[#A1A1AA] line-through">{formatMoney(variant.regularPrice)}</span>
      )}
      {formatMoney(variant.price)}
    </span>
  );

  const submit = () => {
    if (!canAdd) return;
    onAddToCart(makeCatalogCartItem(selectedProduct, selection));
    setSelectedProduct(null);
  };
  const priceSummary = (item) => (
    <div
      className="grid min-h-0 max-h-40 grid-cols-1 gap-1.5 overflow-y-auto overscroll-y-contain pr-1 text-left touch-pan-y"
      style={{ WebkitOverflowScrolling: "touch", touchAction: "pan-y" }}
    >
      {item.variants.map((variant) => (
        <div
          key={variant.id}
          className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#22222B]/80 px-2.5 py-1.5 text-xs"
        >
          <span className="min-w-0 whitespace-normal break-words text-[#A1A1AA]">
            {variant.flavor ? `${variant.flavor} · ` : ""}
            {variant.label}
          </span>
          {priceDisplay(variant)}
        </div>
      ))}
    </div>
  );
  const sizeOptions = selectedProduct?.variants || [];

  return (
    <section className="min-h-screen bg-transparent px-0 py-5 mb-20 sm:px-2">
      <div className="mx-auto max-w-7xl">
        <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2 overflow-x-auto pb-2 lg:pb-0">
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setActiveCategory(category)}
                className={`font-heading shrink-0 rounded-full px-5 py-2.5 text-sm font-semibold transition-all duration-300 ${activeCategory === category ? "bg-[#E63946] text-white shadow-lg shadow-[#E63946]/20" : "border border-white/10 bg-[#22222B] text-[#F5F5F5] hover:bg-[#15151C]"}`}
              >
                {category}
              </button>
            ))}
          </div>
          <div className="w-full lg:max-w-[360px]">
            <input
              type="text"
              placeholder="Search the menu..."
              value={search}
              onChange={(event) => updateSearch(event.target.value)}
              aria-label="Search menu items"
              className="w-full rounded-xl border border-white/10 bg-[#15151C] px-5 py-3 text-sm text-[#F5F5F5] outline-none transition-all placeholder:text-[#A1A1AA] focus:border-[#E63946] focus:ring-2 focus:ring-[#E63946]/20"
            />
          </div>
        </div>
        {catalogLoading ? (
          <div className="py-20 text-center text-[#A1A1AA]">Loading menu...</div>
        ) : catalogError ? (
          <div className="py-20 text-center">
            <h3 className="display-heading text-2xl text-[#F5F5F5]">Unable to load the menu</h3>
            <p className="mt-2 text-[#A1A1AA]">{catalogError}</p>
            <button type="button" onClick={onRetryCatalog} className="mt-5 rounded-xl bg-[#E63946] px-5 py-2.5 font-bold text-white hover:bg-[#C92D3A]">Retry</button>
          </div>
        ) : filteredItems.length ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-10 pt-12 sm:gap-x-6 sm:gap-y-16 sm:pt-16 lg:grid-cols-3 lg:gap-x-8 lg:gap-y-20 xl:grid-cols-4">
            {filteredItems.map((item, index) => (
              <Reveal key={item.id} className="h-full" delay={(index % 4) * 70} scale>
                <article className="group relative flex h-full min-h-[220px] flex-col overflow-visible rounded-2xl border border-white/10 bg-[#15151C] px-3 pb-3 pt-[5rem] shadow-lg shadow-black/20 transition-all duration-300 hover:-translate-y-2 hover:border-[#E63946]/40 hover:shadow-xl hover:shadow-black/30 sm:min-h-[250px] sm:px-5 sm:pb-5 sm:pt-28">
                <div className="absolute -top-8 left-1/2 z-10 flex h-24 w-24 -translate-x-1/2 items-center justify-center sm:-top-16 sm:h-36 sm:w-36 lg:-top-20 lg:h-[190px] lg:w-[190px]">
                  <ImageWithSkeleton
                    src={item.image}
                    alt={item.name}
                    className="object-contain drop-shadow-[0_12px_15px_rgba(0,0,0,0.45)] transition-transform duration-500 ease-out lg:group-hover:scale-110 lg:group-hover:-translate-y-2"
                    skeletonClassName="rounded-full"
                  />
                </div>
                <div
                  className={`mt-auto flex flex-col gap-2 transition-all duration-300 sm:gap-3 ${browseMode ? "" : "lg:group-hover:opacity-0"}`}
                >
                  <h3 className="display-heading text-center text-base leading-tight text-[#F5F5F5] sm:text-lg">
                    {item.name}
                  </h3>
                  <span className="mx-auto w-fit rounded-full border border-white/10 px-2.5 py-1 text-center text-[10px] font-medium text-[#A1A1AA] sm:px-3 sm:text-xs">
                    {item.category}
                  </span>
                  {browseMode && (
                    <>
                      <p className="m-0 text-center text-xs leading-4 text-[#A1A1AA] sm:text-sm sm:leading-5">
                        {item.description}
                      </p>
                      <div className="rounded-xl border border-white/10 bg-[#15151C]/90 p-1.5 sm:p-2">
                        {priceSummary(item)}
                      </div>
                      {!isCatalogItemAvailableForQuantity(item) && (
                        <span className="mx-auto w-fit rounded-full bg-rose-400/10 px-2.5 py-1 text-center text-[10px] font-extrabold text-rose-300">
                          Out of Stock
                        </span>
                      )}
                    </>
                  )}
                  {showAddToCart && (
                    <button
                      type="button"
                      onClick={() => openProduct(item)}
                      className="hidden h-10 w-10 shrink-0 self-end items-center justify-center rounded-xl bg-[#E63946] text-white transition-all duration-300 hover:scale-105 hover:bg-[#C92D3A] active:scale-95 lg:flex"
                      aria-label={`Customize ${item.name}`}
                    >
                      <span className="text-xl">+</span>
                    </button>
                  )}
                </div>
                {!browseMode && (
                  <div className="pointer-events-none mt-2 flex flex-1 flex-col justify-end gap-3 opacity-100 transition-all duration-300 sm:mt-4 lg:absolute lg:inset-x-5 lg:bottom-5 lg:mt-0 lg:translate-y-3 lg:opacity-0 lg:group-hover:pointer-events-auto lg:group-hover:translate-y-0 lg:group-hover:opacity-100">
                    {!showAddToCart && (
                      <div className="pointer-events-auto min-h-0 rounded-xl border border-white/10 bg-[#15151C]/90 p-1.5 shadow-lg shadow-black/20 sm:p-2">
                        {priceSummary(item)}
                      </div>
                    )}
                    {!isCatalogItemAvailableForQuantity(item) && (
                      <span className="mx-auto w-fit rounded-full bg-rose-400/10 px-2.5 py-1 text-center text-[10px] font-extrabold text-rose-300">
                        Out of Stock
                      </span>
                    )}
                    {showAddToCart && (
                      <button
                        type="button"
                        onClick={() => openProduct(item)}
                        disabled={!isCatalogItemAvailableForQuantity(item)}
                        className="pointer-events-auto w-full rounded-xl bg-[#E63946] px-2 py-2.5 text-xs font-bold text-white transition-all hover:bg-[#C92D3A] sm:px-4 sm:py-3 sm:text-sm"
                      >
                        {Object.values(cart).some(
                           (cartItem) =>
                             cartItem.menuItemId === item.itemId ||
                             cartItem.productId === item.legacyId,
                        )
                          ? "Customize & Add Again"
                          : "Customize & Add"}
                      </button>
                    )}
                  </div>
                )}
                </article>
              </Reveal>
            ))}
          </div>
        ) : (
          <div className="py-20 text-center">
            <h3 className="display-heading text-2xl text-[#F5F5F5]">
              {catalogItems.length
                ? `No menu items in ${activeCategory}`
                : "No menu items are available"}
            </h3>
            <p className="mt-2 text-[#A1A1AA]">
              {catalogItems.length
                ? "Try another search or select a different category."
                : "The menu is currently empty. Please check again later."}
            </p>
            {catalogItems.length > 0 && <button
              type="button"
              onClick={() => {
                updateSearch("");
                setActiveCategory("All");
              }}
              className="mt-5 rounded-xl bg-[#E63946] px-5 py-2.5 font-bold text-white hover:bg-[#C92D3A]"
            >
              Clear Filters
            </button>}
          </div>
        )}
      </div>
      {selectedProduct && (
        <div
          className="mobile-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={(event) =>
            event.target === event.currentTarget && setSelectedProduct(null)
          }
        >
          <section
            role="dialog"
            aria-modal="true"
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#15151C] p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="display-heading text-2xl text-[#F5F5F5]">
                  {selectedProduct.name}
                </h2>
                <p className="mt-1 text-sm text-[#A1A1AA]">
                  Choose your order details.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                aria-label="Close customization"
                className="text-2xl text-[#A1A1AA] hover:text-[#E63946]"
              >
                ×
              </button>
            </div>
            {selectedProduct.variants.length > 1 && (
              <fieldset className="mt-5">
                <legend className="mb-2 font-bold text-[#F5F5F5]">
                  Size / serving
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  {sizeOptions.map((option) => {
                    return (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() =>
                          setSelection((current) => ({
                            ...current,
                            variantId: option.id,
                          }))
                        }
                        disabled={option.available === false}
                        className={`rounded-lg border px-3 py-2 text-left text-sm ${selection.variantId === option.id ? "border-[#E63946] bg-[#E63946]/20 text-white" : "border-white/10 bg-[#22222B] text-[#A1A1AA]"}`}
                      >
                        {option.label}
                        <span className="float-right">{priceDisplay(option)}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
            {selectedProduct.options?.length > 0 && (
              <fieldset className="mt-5">
                <legend className="mb-2 font-bold text-[#F5F5F5]">
                  Customizations
                </legend>
                <div className="space-y-2">
                  {selectedProduct.options.map((addOn) => {
                    const checked = selection.optionIds?.includes(addOn.id);
                    return (
                      <label
                        key={addOn.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-[#22222B] px-3 py-2 text-sm text-[#F5F5F5]"
                      >
                        <span>{addOn.label}{Number(addOn.price || 0) > 0 ? ` (+${formatMoney(addOn.price)})` : ""}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={addOn.available === false}
                          onChange={() =>
                            setSelection((current) => ({
                              ...current,
                              optionIds: checked
                                ? current.optionIds.filter((id) => id !== addOn.id)
                                : [...current.optionIds, addOn.id],
                            }))
                          }
                        />
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
            <div className="mt-5 rounded-xl border border-white/10 bg-[#22222B]/60 p-3 transition-all duration-300 focus-within:border-[#E63946]/50 focus-within:bg-[#22222B]">
              <label
                htmlFor="special-instructions"
                className="block text-sm font-bold text-[#F5F5F5]"
              >
                Special Instructions{" "}
                <span className="font-normal text-[#A1A1AA]">(Optional)</span>
              </label>
              <textarea
                id="special-instructions"
                rows="2"
                maxLength="240"
                value={selection.notes || ""}
                onChange={(event) =>
                  setSelection((current) => ({
                    ...current,
                    notes: event.target.value,
                  }))
                }
                placeholder="E.g., No onions, extra sauce, sauce on the side..."
                className="mt-2 w-full resize-none rounded-lg border border-white/10 bg-[#15151C] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none transition placeholder:text-[#777781] focus:border-[#E63946] focus:ring-2 focus:ring-[#E63946]/20"
              />
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-white/10 pt-4">
              <span className="font-bold text-[#A1A1AA]">Unit total</span>
              <span className="font-heading text-2xl font-bold text-[#E63946]">
                {PROMOTIONS_ENABLED && currentVariant?.isPromo && (
                  <span className="mr-2 text-base text-[#A1A1AA] line-through">
                    {formatMoney((currentVariant.regularPrice || 0) + selectedAddOnTotal)}
                  </span>
                )}
                {formatMoney((currentVariant?.price || 0) + selectedAddOnTotal)}
              </span>
            </div>
            <button
              type="button"
              disabled={!canAdd}
              onClick={submit}
              className="mt-4 w-full rounded-xl bg-[#E63946] px-4 py-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 hover:bg-[#C92D3A]"
            >
              Add to Cart
            </button>
            {inventoryError && (
              <p className="mt-2 text-center text-xs font-bold text-rose-300" role="alert">
                {inventoryError}
              </p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
export default Menu;
