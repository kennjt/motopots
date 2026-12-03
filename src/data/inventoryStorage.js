import { loadCatalogForStaff } from "./catalogService";
import { supabase } from "../utils/supabase";

export const INVENTORY_STORAGE_KEY = "motopots-inventory";
export const INVENTORY_UPDATED_EVENT = "motopots-inventory-updated";
export const DEFAULT_INVENTORY_CATEGORIES = [
  "Dairy & Milks", "Coffee & Syrups", "Poultry & Meats", "Sauces & Condiments",
  "Dry Mix & Flours", "Halo-Halo Prep", "Cold Station",
];
const MOVEMENT_TYPES = new Set(["Stock In", "Stock Out", "Adjustment", "Waste", "Return", "Purchase Receipt"]);

function throwQueryError(message, error) {
  if (error) throw new Error(`${message}: ${error.message || "database request failed"}`);
}

function movementDelta(movement) {
  const quantity = Number(movement.quantity);
  if (["Stock In", "Purchase Receipt"].includes(movement.type)) return quantity;
  if (movement.type === "Return") return movement.direction === "out" ? -quantity : quantity;
  if (["Stock Out", "Waste"].includes(movement.type)) return -quantity;
  return movement.direction === "out" ? -quantity : quantity;
}

function normalizeMovement(row, itemById) {
  const item = itemById.get(row.inventory_id);
  const type = MOVEMENT_TYPES.has(row.movement_type) ? row.movement_type : "Adjustment";
  const quantity = Number(row.quantity);
  const movedAt = row.moved_at || new Date().toISOString();
  return {
    id: row.movement_id, ingredientId: row.inventory_id,
    ingredientName: item?.name || "Inventory item", type,
    direction: movementDelta({ type, quantity, direction: type === "Stock Out" ? "out" : "in" }) < 0 ? "out" : "in",
    quantity, unit: item?.unit || "", beforeStock: null, afterStock: null,
    reason: row.reason || "", date: movedAt.slice(0, 10),
    responsibleEmployeeId: row.employee_id, supplierId: row.supplier_id,
    orderId: row.order_id || null, unitCost: row.unit_cost == null ? 0 : Number(row.unit_cost),
    createdAt: movedAt,
  };
}

export async function readInventoryState() {
  const [itemsResult, recipesResult, movementsResult, suppliersResult, catalog] = await Promise.all([
    supabase.from("inventory_item").select("inventory_id, item_name, stock_category, unit, qty_on_hand, reorder_level, is_active").eq("is_active", true).order("item_name"),
    supabase.from("recipe").select("item_id, inventory_id, qty_used"),
    supabase.from("stock_movement").select("movement_id, inventory_id, supplier_id, employee_id, movement_type, quantity, unit_cost, reason, moved_at, order_id").order("moved_at", { ascending: false }),
    supabase.from("supplier").select("supplier_id, supplier_name, contact_no, address, email").order("supplier_name"),
    loadCatalogForStaff(),
  ]);
  throwQueryError("Unable to load inventory items", itemsResult.error);
  throwQueryError("Unable to load recipes", recipesResult.error);
  throwQueryError("Unable to load stock movements", movementsResult.error);
  throwQueryError("Unable to load suppliers", suppliersResult.error);

  const items = (itemsResult.data || []).map((row) => ({
    id: row.inventory_id, name: row.item_name, category: row.stock_category || "Uncategorized",
    stock: Number(row.qty_on_hand), capacity: null, unit: row.unit, unitCost: 0,
    threshold: Number(row.reorder_level), expiresAt: "", updatedAt: new Date().toISOString(),
  }));
  const itemById = new Map(items.map((item) => [item.id, item]));
  const movements = (movementsResult.data || []).map((row) => normalizeMovement(row, itemById));
  items.forEach((item) => {
    const latestCost = movements.find((movement) => movement.ingredientId === item.id && movement.unitCost > 0);
    if (latestCost) item.unitCost = latestCost.unitCost;
  });
  const menuItems = catalog.items || [];
  const menuNames = new Map(menuItems.map((item) => [item.id, item.name]));
  const recipesByItem = new Map();
  (recipesResult.data || []).forEach((row) => {
    const recipe = recipesByItem.get(row.item_id) || {
      id: row.item_id, menuItemId: row.item_id, menuItemName: menuNames.get(row.item_id) || "Menu item",
      yieldAmount: 1, instructions: "", ingredients: [], quantityBasis: "per-serving",
    };
    const item = itemById.get(row.inventory_id);
    recipe.ingredients.push({ ingredientId: row.inventory_id, ingredientName: item?.name || "Inventory item", quantityPerServing: Number(row.qty_used), unit: item?.unit || "" });
    recipesByItem.set(row.item_id, recipe);
  });
  const suppliers = (suppliersResult.data || []).map((row) => ({
    id: row.supplier_id, name: row.supplier_name, contactName: "", phone: row.contact_no || "",
    email: row.email || "", address: row.address || "", inventoryItemIds: [],
  }));
  return {
    items,
    categories: [...new Set([...DEFAULT_INVENTORY_CATEGORIES, ...items.map((item) => item.category)])],
    recipes: [...recipesByItem.values()], stockMovements: movements, suppliers,
    purchaseTransactions: [], completedOrderIds: [], menuItems,
  };
}

async function adjustInventory({ inventoryId, delta, movementType, reason, unitCost = null, supplierId = null }) {
  const { data, error } = await supabase.rpc("adjust_inventory_stock", {
    p_inventory_id: inventoryId, p_quantity_delta: delta, p_movement_type: movementType,
    p_reason: reason || null, p_unit_cost: unitCost == null ? null : Number(unitCost),
    p_supplier_id: supplierId || null,
  });
  throwQueryError("Unable to save stock movement", error);
  return data;
}

async function syncItems(previous, next) {
  const previousById = new Map(previous.items.map((item) => [item.id, item]));
  const previousMovementIds = new Set(previous.stockMovements.map((movement) => movement.id));
  const newMovements = next.stockMovements.filter((movement) => !previousMovementIds.has(movement.id));
  const movementByItem = new Map(newMovements.map((movement) => [movement.ingredientId, movement]));
  for (const item of next.items) {
    const oldItem = previousById.get(item.id);
    if (!oldItem) {
      const { error } = await supabase.from("inventory_item").insert({ inventory_id: item.id, item_name: item.name, stock_category: item.category || null, unit: item.unit, qty_on_hand: 0, reorder_level: Number(item.threshold) || 0, is_active: true });
      throwQueryError("Unable to create inventory item", error);
    } else {
      const { error } = await supabase.from("inventory_item").update({ item_name: item.name, stock_category: item.category || null, unit: item.unit, reorder_level: Number(item.threshold) || 0, is_active: true }).eq("inventory_id", item.id);
      throwQueryError("Unable to update inventory item", error);
    }
    const movement = movementByItem.get(item.id);
    if (movement) {
      await adjustInventory({ inventoryId: item.id, delta: movementDelta(movement), movementType: movement.type, reason: movement.reason, unitCost: movement.unitCost, supplierId: movement.supplierId });
    } else if (oldItem && Number(item.stock) !== Number(oldItem.stock)) {
      await adjustInventory({ inventoryId: item.id, delta: Number(item.stock) - Number(oldItem.stock), movementType: "Adjustment", reason: "Inventory quantity updated" });
    } else if (!oldItem && Number(item.stock) > 0) {
      await adjustInventory({ inventoryId: item.id, delta: Number(item.stock), movementType: "Stock In", reason: "Opening stock", unitCost: Number(item.unitCost) || null });
    }
  }
  for (const item of previous.items) {
    if (!next.items.some((candidate) => candidate.id === item.id)) {
      const { error } = await supabase.from("inventory_item").update({ is_active: false }).eq("inventory_id", item.id);
      throwQueryError("Unable to archive inventory item", error);
    }
  }
}

async function syncRecipes(previous, next) {
  const previousKeys = new Set(previous.recipes.flatMap((recipe) => recipe.ingredients.map((ingredient) => `${recipe.menuItemId}:${ingredient.ingredientId}`)));
  const nextKeys = new Set();
  for (const recipe of next.recipes) {
    for (const ingredient of recipe.ingredients) {
      const key = `${recipe.menuItemId}:${ingredient.ingredientId}`;
      nextKeys.add(key);
      const { error } = await supabase.from("recipe").upsert({ item_id: recipe.menuItemId, inventory_id: ingredient.ingredientId, qty_used: Number(ingredient.quantityPerServing) }, { onConflict: "item_id,inventory_id" });
      throwQueryError("Unable to save recipe", error);
    }
  }
  for (const key of previousKeys) {
    if (!nextKeys.has(key)) {
      const [itemId, inventoryId] = key.split(":");
      const { error } = await supabase.from("recipe").delete().eq("item_id", itemId).eq("inventory_id", inventoryId);
      throwQueryError("Unable to delete recipe ingredient", error);
    }
  }
}

async function syncSuppliers(previous, next) {
  for (const supplier of next.suppliers) {
    const { error } = await supabase.from("supplier").upsert({ supplier_id: supplier.id, supplier_name: supplier.name, contact_no: supplier.phone || null, address: supplier.address || null, email: supplier.email || null }, { onConflict: "supplier_id" });
    throwQueryError("Unable to save supplier", error);
  }
  for (const supplier of previous.suppliers) {
    if (!next.suppliers.some((candidate) => candidate.id === supplier.id)) {
      const { error } = await supabase.from("supplier").delete().eq("supplier_id", supplier.id);
      throwQueryError("Unable to delete supplier", error);
    }
  }
}

export async function saveInventoryState(nextState) {
  const previous = await readInventoryState();
  await syncItems(previous, nextState);
  await syncRecipes(previous, nextState);
  await syncSuppliers(previous, nextState);
  window.dispatchEvent(new Event(INVENTORY_UPDATED_EVENT));
  return readInventoryState();
}

export async function deductOrderRecipeStock() {
  throw new Error("Supabase orders deduct stock atomically when they enter Preparing.");
}
