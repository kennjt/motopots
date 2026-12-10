import { supabase } from "../utils/supabase";
import { loadCatalogForStaff, PROMOTIONS_ENABLED } from "./catalogService";

const IMAGE_BUCKET = "menu-images";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function throwQueryError(message, error) {
  if (error) throw new Error(`${message}: ${error.message || "database request failed"}`);
}

export function isDuplicateCategoryError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  return error?.code === "23505" ||
    message.includes("category_category_name_key") ||
    (message.includes("duplicate") && message.includes("category"));
}

function requireUuid(value, label) {
  if (!isUuid(value)) throw new Error(`${label} must be a valid UUID.`);
  return value;
}

function requirePrice(value, label) {
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0) throw new Error(`${label} must be a valid non-negative number.`);
  return price;
}

function assertUnique(values, label) {
  const seen = new Set();
  values.forEach((value) => {
    const key = String(value).trim().toLowerCase();
    if (seen.has(key)) throw new Error(`${label} contains duplicates.`);
    seen.add(key);
  });
}

function normalizedName(value) {
  return String(value ?? "").trim().toLowerCase();
}

function assertValidOptionGroupNames(groups, originalGroups = []) {
  const originalById = new Map(
    originalGroups
      .filter((group) => group.id)
      .map((group) => [group.id, group]),
  );
  const groupsByName = new Map();

  groups.forEach((group) => {
    const name = normalizedName(group.name);
    const original = group.id ? originalById.get(group.id) : null;
    const unchangedExistingGroup = Boolean(
      original && normalizedName(original.name) === name,
    );
    const entries = groupsByName.get(name) || [];
    entries.push({ unchangedExistingGroup });
    groupsByName.set(name, entries);
  });

  groupsByName.forEach((entries) => {
    if (entries.length > 1 && entries.some((entry) => !entry.unchangedExistingGroup)) {
      throw new Error("Option group names contains duplicates.");
    }
  });
}

function optionPayload(option) {
  return {
    id: option.id ?? null,
    name: String(option.label || "").trim(),
    extraPrice: requirePrice(option.price, `Option ${option.label || "name"} price`),
    available: option.available !== false,
    sortOrder: option.sortOrder == null ? 0 : Number(option.sortOrder),
  };
}

export function buildOptionGroups(product) {
  const groups = (product.optionGroups || []).map((group) => ({
    id: group.id ?? null,
    name: group.name,
    selectionType: group.selectionType,
    required: Boolean(group.required),
    minSelections: Number(group.minSelections || 0),
    maxSelections: group.maxSelections == null ? null : Number(group.maxSelections),
    sortOrder: group.sortOrder == null ? 0 : Number(group.sortOrder),
    options: (group.options || []).map(optionPayload),
  }));
  if ((product.addOns || []).length && !groups.some((group) => group.name?.trim().toLowerCase() === "add-ons")) {
    groups.push({
      id: null,
      name: "Add-ons",
      selectionType: "MULTIPLE",
      required: false,
      minSelections: 0,
      maxSelections: null,
      sortOrder: groups.length,
      options: product.addOns.map(optionPayload),
    });
  }
  if ((product.flavors || []).length && !groups.some((group) => group.name?.trim().toLowerCase() === "flavors")) {
    groups.push({
      id: null,
      name: "Flavors",
      selectionType: "SINGLE",
      required: false,
      minSelections: 0,
      maxSelections: null,
      sortOrder: groups.length,
      options: product.flavors.map((label) => optionPayload({ label, price: 0 })),
    });
  }
  return groups;
}

export function buildPromotionPayload(product, originalVariants = product.originalVariants || []) {
  return (product.variants || []).map((variant) => ({
    variantId: originalVariants.some((original) => original.id === variant.id)
      ? variant.id
      : null,
    variantName: variant.label.trim(),
    promoPrice: variant.promoPrice === "" || variant.promoPrice == null ? null : Number(variant.promoPrice),
  }));
}

export function canManagePromotions(role) {
  return role === "owner";
}

export function getPromotionEditorState(role, promotionsEnabled = PROMOTIONS_ENABLED) {
  return {
    canManage: canManagePromotions(role),
    showControls: promotionsEnabled && canManagePromotions(role),
  };
}

export function toCatalogEditorVariants(variants = []) {
  return variants.map((variant) => ({
    ...variant,
    price: String(variant.regularPrice ?? variant.price),
    promoPrice: variant.promoPrice == null ? "" : String(variant.promoPrice),
  }));
}

export function validatePromotionalPrice(value, regularPrice, label = "Promotional price") {
  if (value === null || value === undefined || value === "") return null;
  const promoPrice = Number(value);
  if (!Number.isFinite(promoPrice) || promoPrice <= 0 || promoPrice >= Number(regularPrice)) {
    throw new Error(`${label} must be greater than zero and lower than the regular price.`);
  }
  return promoPrice;
}

function validateProduct(product, groups, promotionsEnabled = PROMOTIONS_ENABLED) {
  if (!product || !product.name?.trim()) throw new Error("A menu item name is required.");
  requireUuid(product.categoryId, "Category ID");
  if (product.itemId != null) requireUuid(product.itemId, "Menu item ID");

  const variants = product.variants || [];
  if (!variants.length) throw new Error("At least one variant is required.");
  assertUnique(variants.map((variant) => variant.label), "Variant names");
  const originalVariants = product.originalVariants || (product.itemId ? variants : []);
  const originalVariantIds = new Set(originalVariants.map((variant) => variant.id).filter(Boolean));
  const existingVariantIds = variants
    .map((variant) => variant.id)
    .filter((id) => id !== null && id !== undefined && id !== "")
    .map((id) => {
      if (product.itemId == null) throw new Error("New variants must omit a database ID.");
      if (!originalVariantIds.has(id)) throw new Error("New variants must omit a database ID.");
      return requireUuid(id, "Variant ID");
    });
  assertUnique(existingVariantIds, "Variant IDs");
  variants.forEach((variant) => {
    if (!variant.label?.trim()) throw new Error("Variant names are required.");
    const regularPrice = requirePrice(variant.price, `Variant ${variant.label} price`);
    if (promotionsEnabled) validatePromotionalPrice(variant.promoPrice, regularPrice, `Promotional price for ${variant.label}`);
  });

  assertValidOptionGroupNames(
    groups,
    product.originalOptionGroups || (product.itemId ? product.optionGroups || [] : []),
  );
  assertUnique(groups.filter((group) => group.id).map((group) => requireUuid(group.id, "Option group ID")), "Option group IDs");
  const optionIds = [];
  groups.forEach((group) => {
    if (!group.name?.trim()) throw new Error("Option group names are required.");
    if (!["SINGLE", "MULTIPLE"].includes(group.selectionType)) throw new Error(`Invalid selection type for ${group.name}.`);
    const min = group.minSelections;
    const max = group.maxSelections;
    if (!Number.isInteger(min) || min < 0 || (max !== null && (!Number.isInteger(max) || max < min))) {
      throw new Error(`Invalid selection limits for ${group.name}.`);
    }
    if (!Number.isInteger(group.sortOrder) || group.sortOrder < 0) throw new Error(`Invalid sort order for ${group.name}.`);
    assertUnique(group.options.map((option) => option.name), `Option names in ${group.name}`);
    group.options.forEach((option) => {
      if (!option.name?.trim()) throw new Error("Option names are required.");
      if (option.id) optionIds.push(requireUuid(option.id, "Option ID"));
      requirePrice(option.extraPrice, `Option ${option.name} price`);
    });
  });
  assertUnique(optionIds, "Option IDs");
}

export async function saveCatalogProduct(product, { imageFile = null, promotionsEnabled = PROMOTIONS_ENABLED } = {}) {
  const itemId = product.itemId == null ? null : requireUuid(product.itemId, "Menu item ID");
  const groups = buildOptionGroups(product);
  const originalVariants = product.originalVariants || (itemId ? product.variants || [] : []);
  console.log("Catalog variant ID diagnostic:", {
    itemId,
    variants: product.variants?.map((variant) => ({
      id: variant.id,
      label: variant.label,
      name: variant.name,
    })),
    originalVariants: originalVariants?.map((variant) => ({
      id: variant.id,
      label: variant.label,
      name: variant.name,
    })),
  });
  validateProduct({ ...product, itemId, originalVariants }, groups, promotionsEnabled);
  const originalGroups = product.originalOptionGroups || product.optionGroups || [];
  const variantIdsToArchive = originalVariants
    .map((variant) => variant.id)
    .filter((id) => isUuid(id) && !(product.variants || []).some((variant) => variant.id === id));
  const activeOptionIds = groups.flatMap((group) => group.options.map((option) => option.id).filter(Boolean));
  const optionIdsToArchive = originalGroups
    .flatMap((group) => group.options || [])
    .map((option) => option.id)
    .filter((id) => isUuid(id) && !activeOptionIds.includes(id));
  assertUnique(variantIdsToArchive, "Archived variant IDs");
  assertUnique(optionIdsToArchive, "Archived option IDs");
  let photo = product.photo || null;
  let uploadedPath = null;
  if (imageFile) {
    if (!IMAGE_TYPES.has(imageFile.type) || imageFile.size > MAX_IMAGE_BYTES) {
      throw new Error("Please choose a JPG, PNG, or WEBP image smaller than 5 MB.");
    }
    const itemId = isUuid(product.itemId) ? product.itemId : crypto.randomUUID();
    uploadedPath = `${itemId}/${crypto.randomUUID()}-${imageFile.name.replace(/[^a-zA-Z0-9._-]/g, "-")}`;
    const { error } = await supabase.storage.from(IMAGE_BUCKET).upload(uploadedPath, imageFile, { contentType: imageFile.type, upsert: false });
    throwQueryError("Unable to upload menu image", error);
    photo = uploadedPath;
  }

  const { data, error } = await supabase.rpc("save_menu_catalog_item", {
    p_item_id: itemId,
    p_category_id: product.categoryId,
    p_item_name: product.name.trim(),
    p_description: product.description.trim(),
    p_photo: photo,
    p_is_available: product.available !== false,
    p_variants: (product.variants || []).map((variant) => ({
      id: originalVariants.some((original) => original.id === variant.id) ? variant.id : null,
      name: variant.label.trim(),
      price: Number(variant.price),
      available: variant.available !== false,
    })),
    p_variant_ids_to_archive: variantIdsToArchive,
    p_option_groups: groups,
    p_option_ids_to_archive: optionIdsToArchive,
  });
  if (error) {
    if (uploadedPath) await supabase.storage.from(IMAGE_BUCKET).remove([uploadedPath]);
    throwQueryError("Unable to save menu catalog", error);
  }

  if (product.photo && product.photo !== photo && !/^https?:\/\//i.test(product.photo)) {
    const { count, error: referenceError } = await supabase.from("menu_item").select("item_id", { count: "exact", head: true }).eq("photo", product.photo);
    if (referenceError) {
      console.warn("Unable to verify shared menu image references; retaining old object.", referenceError);
    } else if (count === 0) {
      await supabase.storage.from(IMAGE_BUCKET).remove([product.photo]);
    }
  }
  if (promotionsEnabled) {
    const promotionPayload = buildPromotionPayload(product, originalVariants);
    const { error: promotionError } = await supabase.rpc("set_menu_item_promotions", {
      p_item_id: data,
      p_variants: promotionPayload,
    });
    throwQueryError("Unable to save promotional prices", promotionError);
  }
  return { itemId: data, previousPhoto: product.photo || null, photo };
}

export async function updateCatalogProductAvailability(product, available) {
  const itemId = requireUuid(product?.itemId || product?.id, "Menu item ID");
  const { data, error } = await supabase
    .from("menu_item")
    .update({ is_available: available === true })
    .eq("item_id", itemId)
    .select("item_id, is_available")
    .single();
  throwQueryError("Unable to update menu item availability", error);
  if (!data || data.item_id !== itemId) {
    throw new Error("The database did not confirm the selected menu item's availability update.");
  }
  return data;
}

export async function deleteCatalogProduct(product) {
  const itemId = requireUuid(product?.itemId || product?.id, "Menu item ID");
  const { data, error } = await supabase.rpc("delete_menu_catalog_item", {
    p_item_id: itemId,
  });
  throwQueryError("Unable to delete menu item", error);
  if (data !== itemId) {
    throw new Error("The database did not confirm deletion of the selected menu item.");
  }
  return data;
}

export async function saveCatalogCategory(categoryId, name) {
  const { error } = await supabase.from("category").update({ category_name: name.trim() }).eq("category_id", categoryId);
  throwQueryError("Unable to save category", error);
}

export async function createCatalogCategory(name) {
  const { error } = await supabase.from("category").insert({ category_name: name.trim(), sort_order: 0 });
  if (isDuplicateCategoryError(error)) {
    throw new Error("A category with that name already exists.");
  }
  throwQueryError("Unable to create category", error);
}

export async function deleteCatalogCategory(categoryId) {
  const { count, error: referenceError } = await supabase
    .from("menu_item")
    .select("item_id", { count: "exact", head: true })
    .eq("category_id", categoryId);
  throwQueryError("Unable to verify category references", referenceError);
  if (count > 0) throw new Error("Category is still assigned to menu items and cannot be deleted.");
  const { error } = await supabase.from("category").delete().eq("category_id", categoryId);
  throwQueryError("Unable to delete category", error);
}

export async function refreshStaffCatalog() {
  return loadCatalogForStaff();
}
