import { loadEmployeeOrders } from "./employeeOrderService";
import { listExpenses } from "./expenseService";

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function getOrderId(order) {
  const camelId = order?.orderId;
  const snakeId = order?.order_id;
  if (camelId !== undefined && snakeId !== undefined && String(camelId) !== String(snakeId)) {
    throw new Error("Order identifiers conflict.");
  }
  const value = camelId ?? snakeId;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function deduplicateOrders(orders) {
  if (!Array.isArray(orders)) throw new Error("Canonical order records are unavailable.");
  const byId = new Map();
  return orders.map((order) => {
    if (!order || typeof order !== "object") throw new Error("A canonical order record is malformed.");
    const id = getOrderId(order);
    if (!id) throw new Error("A canonical order record is missing its database order ID.");
    const prior = byId.get(id);
    if (prior && stableSerialize(prior) !== stableSerialize(order)) {
      throw new Error(`Conflicting duplicate order records were found for ${id}.`);
    }
    if (prior) return null;
    byId.set(id, order);
    return order;
  }).filter(Boolean);
}

function normalizeExpense(expense) {
  if (!expense || typeof expense !== "object") throw new Error("A canonical expense record is malformed.");
  const canonicalDate = expense.expense_date;
  if (typeof canonicalDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(canonicalDate)) {
    throw new Error("A canonical expense record is missing a valid expense_date.");
  }
  const amount = typeof expense.amount === "number"
    ? expense.amount
    : typeof expense.amount === "string" && expense.amount.trim()
      ? Number(expense.amount)
      : NaN;
  if (!Number.isFinite(amount) || amount < 0) throw new Error("A canonical expense record has an invalid amount.");
  return { ...expense, expense_date: canonicalDate };
}

export async function loadReportingData() {
  const [orders, expenses] = await Promise.all([loadEmployeeOrders(), listExpenses()]);
  if (!Array.isArray(expenses)) throw new Error("Canonical expense records are unavailable.");
  return {
    orders: deduplicateOrders(orders),
    expenses: expenses.map(normalizeExpense),
    payments: [],
    paymentDataAvailable: false,
  };
}

