import inasal from "../assets/Inasal.png";
import inasalplatter from "../assets/inasalplatter.png";
import halohalo from "../assets/Special Halo Halo.png";
import sagingConYelo from "../assets/sagingconyelo.png";
import cheesyHaloHalo from "../assets/cheesyhalohalo.png";
import maisConYelo from "../assets/maisconyelo.png";
import octobits from "../assets/octobits.png";
import cheesebomb from "../assets/cheesebomb.png";
import takocanton from "../assets/takocanton.png";
import takofries from "../assets/takofries.png";
import fries from "../assets/fries.png";
import { customerSupabase } from "../utils/customerSupabase";
import { supabase } from "../utils/supabase";

const CATEGORY_FIELDS =
  "category_id, category_name, description, sort_order";
export const PROMOTIONS_ENABLED = false;
const MENU_ITEM_FIELDS =
  "item_id, category_id, item_name, description, photo, prep_time, is_available";
const VARIANT_FIELDS =
  "variant_id, item_id, variant_name, price, promo_price, is_available";
const OPTION_GROUP_FIELDS =
  "option_group_id, item_id, group_name, selection_type, is_required, min_selections, max_selections, sort_order";
const OPTION_FIELDS =
  "option_id, option_group_id, option_name, extra_price, is_available, sort_order";

export function getVariantPricing(variant = {}, promotionsEnabled = PROMOTIONS_ENABLED) {
  const regularPrice = Number(variant.regularPrice ?? variant.price ?? 0);
  const candidatePromoPrice = promotionsEnabled && variant.promoPrice != null
    ? Number(variant.promoPrice)
    : null;
  const isPromo = Number.isFinite(candidatePromoPrice) && candidatePromoPrice > 0 && candidatePromoPrice < regularPrice;
  return {
    regularPrice,
    promoPrice: isPromo ? candidatePromoPrice : null,
    isPromo,
    price: isPromo ? candidatePromoPrice : regularPrice,
  };
}

export const BUNDLED_IMAGE_BY_LEGACY_PRODUCT_ID = Object.freeze({
  inasal,
  "inasal-platter": inasalplatter,
  takoyaki: octobits,
  "cheese-bomb": cheesebomb,
  "tako-canton": takocanton,
  "tako-fries": takofries,
  "special-halo-halo": halohalo,
  "saging-con-yelo": sagingConYelo,
  "cheesy-halo-halo": cheesyHaloHalo,
  "mais-con-yelo": maisConYelo,
  "regular-fries": fries,
});

const BUNDLED_IMAGE_BY_PRODUCT_NAME = Object.freeze({
  "bacolod chicken inasal": inasal,
  "bacolod chicken inasal platter": inasalplatter,
  takoyaki: octobits,
  "cheese bomb": cheesebomb,
  "tako canton": takocanton,
  "tako fries": takofries,
  "special halo-halo": halohalo,
  "saging con yelo": sagingConYelo,
  "cheesy halo-halo": cheesyHaloHalo,
  "mais con yelo": maisConYelo,
  "regular fries": fries,
});

export const LEGACY_PRODUCT_ID_BY_ITEM_ID = Object.freeze({
  "20000000-0000-4000-8000-000000000001": "inasal",
  "20000000-0000-4000-8000-000000000002": "inasal-platter",
  "20000000-0000-4000-8000-000000000003": "takoyaki",
  "20000000-0000-4000-8000-000000000004": "cheese-bomb",
  "20000000-0000-4000-8000-000000000005": "tako-canton",
  "20000000-0000-4000-8000-000000000006": "tako-fries",
  "20000000-0000-4000-8000-000000000007": "regular-fries",
  "20000000-0000-4000-8000-000000000008": "special-halo-halo",
  "20000000-0000-4000-8000-000000000009": "saging-con-yelo",
  "20000000-0000-4000-8000-000000000010": "cheesy-halo-halo",
  "20000000-0000-4000-8000-000000000011": "mais-con-yelo",
});

function queryError(resource, error) {
  const message = error?.message || "The database query failed.";
  return new Error(`Unable to load ${resource}: ${message}`);
}

function resolveImage(itemId, photo, itemName) {
  if (photo) {
    if (/^https?:\/\//i.test(photo)) {
      return { image: photo, imageSource: "storage", unresolvedPhoto: null };
    }
    const { data } = customerSupabase.storage.from("menu-images").getPublicUrl(photo);
    return {
      image: data?.publicUrl || null,
      imageSource: data?.publicUrl ? "storage" : "unresolved-photo",
      unresolvedPhoto: data?.publicUrl ? null : photo,
    };
  }

  const legacyId = LEGACY_PRODUCT_ID_BY_ITEM_ID[itemId];
  const nameKey = String(itemName || "").trim().toLowerCase();
  const bundledImage =
    (legacyId && BUNDLED_IMAGE_BY_LEGACY_PRODUCT_ID[legacyId]) ||
    BUNDLED_IMAGE_BY_PRODUCT_NAME[nameKey];

  if (bundledImage) {
    return {
      image: bundledImage,
      imageSource: "bundled",
      unresolvedPhoto: photo || null,
    };
  }

  console.warn(
    `No verified bundled image mapping exists for catalog item ${itemId}.`,
  );
  return { image: null, imageSource: "unmatched", unresolvedPhoto: null };
}

async function readQuery(query, resource) {
  const { data, error } = await query;
  if (error) throw queryError(resource, error);
  return data || [];
}

async function readCatalogRows(client, { availableOnly = false, itemId } = {}) {
  let menuQuery = client.from("menu_item").select(MENU_ITEM_FIELDS);
  if (availableOnly) menuQuery = menuQuery.eq("is_available", true);
  if (itemId) menuQuery = menuQuery.eq("item_id", itemId);

  const menuItems = await readQuery(menuQuery, "menu items");
  const itemIds = menuItems.map((item) => item.item_id).filter(Boolean);

  // Categories are independent catalog records. Keep empty categories visible
  // instead of restricting the query to IDs found on menu items.
  const categoriesPromise = readQuery(
    client.from("category").select(CATEGORY_FIELDS).order("sort_order", { ascending: true }),
    "categories",
  );

  if (!itemIds.length) {
    const categories = await categoriesPromise;
    return { categories, menuItems, variants: [], optionGroups: [], options: [] };
  }

  let variantQuery = client.from("item_variant").select(VARIANT_FIELDS).in("item_id", itemIds);
  let groupQuery = client.from("option_group").select(OPTION_GROUP_FIELDS).in("item_id", itemIds);
  if (availableOnly) variantQuery = variantQuery.eq("is_available", true);

  const [categories, variants, optionGroups] = await Promise.all([
    categoriesPromise,
    readQuery(variantQuery, "item variants"),
    readQuery(groupQuery, "option groups"),
  ]);

  const groupIds = optionGroups.map((group) => group.option_group_id).filter(Boolean);
  let options = [];
  if (groupIds.length) {
    let optionQuery = client.from("item_option").select(OPTION_FIELDS).in("option_group_id", groupIds);
    if (availableOnly) optionQuery = optionQuery.eq("is_available", true);
    options = await readQuery(optionQuery, "item options");
  }

  return { categories, menuItems, variants, optionGroups, options };
}

export function normalizeCatalog({ categories = [], menuItems = [], variants = [], optionGroups = [], options = [] }, { availableOnly = false, promotionsEnabled = PROMOTIONS_ENABLED } = {}) {
  const categoriesById = new Map(categories.map((row) => [row.category_id, row]));
  const variantsByItemId = new Map();
  const groupsByItemId = new Map();
  const optionsByGroupId = new Map();
  const imageByItemId = {};

  variants.forEach((row) => {
    const rows = variantsByItemId.get(row.item_id) || [];
    const pricing = getVariantPricing({
      regularPrice: row.price,
      promoPrice: row.promo_price,
    }, promotionsEnabled);
    rows.push({
      ...row,
      id: row.variant_id,
      itemId: row.item_id,
      name: row.variant_name,
      label: row.variant_name,
      regularPrice: pricing.regularPrice,
      promoPrice: pricing.promoPrice,
      isPromo: pricing.isPromo,
      price: pricing.price,
      available: row.is_available,
    });
    variantsByItemId.set(row.item_id, rows);
  });

  options.forEach((row) => {
    const rows = optionsByGroupId.get(row.option_group_id) || [];
    rows.push({
      ...row,
      id: row.option_id,
      optionGroupId: row.option_group_id,
      name: row.option_name,
      label: row.option_name,
      price: row.extra_price,
      available: row.is_available,
    });
    optionsByGroupId.set(row.option_group_id, rows);
  });

  optionGroups.forEach((row) => {
    const rows = groupsByItemId.get(row.item_id) || [];
    rows.push({
      ...row,
      id: row.option_group_id,
      itemId: row.item_id,
      name: row.group_name,
      selectionType: row.selection_type,
      required: row.is_required,
      minSelections: row.min_selections,
      maxSelections: row.max_selections,
      options: optionsByGroupId.get(row.option_group_id) || [],
    });
    groupsByItemId.set(row.item_id, rows);
  });

  const items = menuItems.map((row) => {
    const category = categoriesById.get(row.category_id) || null;
    const itemOptions = (groupsByItemId.get(row.item_id) || []).filter(
      (group) => !availableOnly || group.options.length > 0,
    );
    const itemVariants = variantsByItemId.get(row.item_id) || [];
    const imageResolution = resolveImage(row.item_id, row.photo, row.item_name);
    imageByItemId[row.item_id] = imageResolution.image;
    return {
      ...row,
      id: row.item_id,
      itemId: row.item_id,
      legacyId: LEGACY_PRODUCT_ID_BY_ITEM_ID[row.item_id],
      categoryId: row.category_id,
      category: category?.category_name || null,
      name: row.item_name,
      image: imageResolution.image,
      imageSource: imageResolution.imageSource,
      unresolvedPhoto: imageResolution.unresolvedPhoto,
      photo: row.photo,
      prepTime: row.prep_time,
      available: row.is_available,
      variants: itemVariants,
      isPromo: promotionsEnabled && itemVariants.some((variant) => variant.isPromo),
      optionGroups: itemOptions,
      options: itemOptions.flatMap((group) => group.options),
      addOns: itemOptions.flatMap((group) => group.options),
      flavors: itemOptions
        .filter((group) => String(group.name || "").toLowerCase() === "flavors")
        .flatMap((group) => group.options.map((option) => option.label)),
    };
  });

  return {
    categories: categories.map((row) => ({
      ...row,
      id: row.category_id,
      name: row.category_name,
      sortOrder: row.sort_order,
    })),
    items,
    menuItems: items,
    imageByItemId,
  };
}

function selectedCatalogOptionIds(selection = {}) {
  return [...new Set(selection.optionIds || selection.addOns || [])];
}

export function getCatalogVariant(product, selection = {}) {
  const variants = product?.variants || [];
  return (
    variants.find((variant) => variant.id === selection.variantId && variant.available !== false) ||
    (variants.length === 1 && variants[0].available !== false ? variants[0] : null)
  );
}

export function getCatalogSelectionError(product, selection = {}) {
  if (!product) return "This menu item is unavailable.";
  const variant = getCatalogVariant(product, selection);
  if (!variant) return "Choose an available variant before adding this item.";

  const selectedOptionIds = selectedCatalogOptionIds(selection);
  const availableOptions = (product.optionGroups || []).flatMap((group) => group.options || []);
  const selectedOptions = availableOptions.filter((option) => selectedOptionIds.includes(option.id));
  if (selectedOptions.length !== selectedOptionIds.length) {
    return "One or more selected options are unavailable.";
  }

  for (const group of product.optionGroups || []) {
    const selectedCount = selectedOptions.filter(
      (option) => option.optionGroupId === group.id,
    ).length;
    const selectionType = String(group.selectionType || "").toLowerCase();
    const defaultMaximum = selectionType.includes("multiple") ? Infinity : 1;
    const minimum = group.minSelections !== null && group.minSelections !== undefined && Number.isFinite(Number(group.minSelections))
      ? Number(group.minSelections)
      : group.required
        ? 1
        : 0;
    const maximum = group.maxSelections !== null && group.maxSelections !== undefined && Number.isFinite(Number(group.maxSelections))
      ? Number(group.maxSelections)
      : defaultMaximum;
    if (selectedCount < minimum) return `Choose an option for ${group.name}.`;
    if (selectedCount > maximum) return `Choose no more than ${maximum} options for ${group.name}.`;
  }

  return null;
}

export function makeCatalogCartItem(product, selection = {}, { promotionsEnabled = PROMOTIONS_ENABLED } = {}) {
  const error = getCatalogSelectionError(product, selection);
  if (error) throw new Error(error);

  const variant = getCatalogVariant(product, selection);
  const selectedOptionIds = selectedCatalogOptionIds(selection);
  const selectedOptions = (product.optionGroups || [])
    .flatMap((group) => group.options || [])
    .filter((option) => selectedOptionIds.includes(option.id));
  const pricing = getVariantPricing(variant, promotionsEnabled);
  const basePrice = pricing.price;
  const addOnTotal = selectedOptions.reduce(
    (sum, option) => sum + Number(option.price ?? option.extra_price ?? 0),
    0,
  );
  const regularBasePrice = pricing.regularPrice;
  const regularUnitPrice = regularBasePrice + addOnTotal;
  const finalUnitPrice = basePrice + addOnTotal;
  const notes = selection.notes?.trim() || "";
  const details = [
    selection.flavor,
    variant.label,
    ...selectedOptions.map((option) => option.label),
  ].filter(Boolean);
  const menuItemId = product.itemId || product.item_id || product.id;
  const optionKey = selectedOptionIds.slice().sort().join(",");
  return {
    id: `${menuItemId}:${variant.id}:${optionKey}:${notes}`,
    productId: product.legacyId || menuItemId,
    menuItemId,
    name: product.name,
    image: product.image || null,
    variantId: variant.id,
    variant: variant.label,
    flavor: selection.flavor || "",
    optionIds: selectedOptionIds,
    selectedOptions: selectedOptions.map((option) => ({
      optionId: option.id,
      name: option.label,
      label: option.label,
      extraPrice: Number(option.price ?? option.extra_price ?? 0),
      quantity: 1,
    })),
    addOns: selectedOptions.map((option) => option.label),
    details,
    notes,
    quantity: 1,
    basePrice,
    regularBasePrice,
    promotionalBasePrice: pricing.promoPrice,
    promotionApplied: pricing.isPromo,
    regularUnitPrice,
    addOnTotal,
    finalUnitPrice,
    price: finalUnitPrice,
    subtotal: finalUnitPrice,
  };
}

export async function loadPublicCatalog() {
  const rows = await readCatalogRows(customerSupabase, { availableOnly: true });
  const catalog = normalizeCatalog(rows, { availableOnly: true });
  const inventoryRequirements = await loadMenuInventoryAvailability(
    catalog.items.map((item) => item.itemId),
  );
  return {
    ...catalog,
    items: catalog.items.map((item) => ({
      ...item,
      inventoryRequirements: inventoryRequirements[item.itemId] || [],
    })),
    menuItems: catalog.items.map((item) => ({
      ...item,
      inventoryRequirements: inventoryRequirements[item.itemId] || [],
    })),
  };
}

export function isCatalogItemAvailableForQuantity(item, quantity = 1) {
  const requestedQuantity = Number(quantity);
  if (!Number.isFinite(requestedQuantity) || requestedQuantity < 1) return false;
  const inventoryRequirements = item?.inventoryRequirements;
  if (!Array.isArray(inventoryRequirements) || inventoryRequirements.length === 0) return false;
  return inventoryRequirements.every((requirement) => (
    Number(requirement.availableQuantity) >= Number(requirement.requiredQuantity) * requestedQuantity
  ));
}

export function getCatalogInventoryAvailabilityError(item, quantity = 1) {
  return isCatalogItemAvailableForQuantity(item, quantity)
    ? null
    : quantity > 1
      ? "There is not enough ingredient stock for that quantity."
      : "Out of Stock";
}

export async function loadMenuInventoryAvailability(itemIds = []) {
  const ids = [...new Set(itemIds.filter(Boolean))];
  if (!ids.length) return {};
  const { data, error } = await customerSupabase.rpc(
    "get_menu_inventory_availability",
    { p_item_ids: ids },
  );
  if (error) throw queryError("menu inventory availability", error);
  return (data || []).reduce((result, row) => {
    const itemRequirements = result[row.item_id] || [];
    itemRequirements.push({
      inventoryId: row.inventory_id,
      requiredQuantity: Number(row.required_quantity) || 0,
      availableQuantity: Number(row.available_quantity) || 0,
    });
    result[row.item_id] = itemRequirements;
    return result;
  }, {});
}

export async function loadCatalogForStaff() {
  const rows = await readCatalogRows(supabase);
  return normalizeCatalog(rows);
}

export async function getProductById(itemId, { staff = false } = {}) {
  if (!itemId || typeof itemId !== "string") {
    throw new Error("A valid menu item UUID is required.");
  }
  const rows = await readCatalogRows(staff ? supabase : customerSupabase, {
    itemId,
    availableOnly: !staff,
  });
  if (!rows.menuItems.length) {
    throw new Error(`Menu item ${itemId} was not found or is unavailable.`);
  }
  return normalizeCatalog(rows).items[0];
}
