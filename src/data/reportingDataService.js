import { loadEmployeeOrders } from "./employeeOrderService";
import { listExpenses } from "./expenseService";
import { loadSalesRecords } from "./salesRecordsService";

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
  if (!Array.isArray(orders)) throw new Error("Canonical employee order records are unavailable.");
  const byId = new Map();
  return orders.filter((order) => {
    if (!order || typeof order !== "object") throw new Error("An employee order record is malformed.");
    const id = getOrderId(order);
    if (!id) throw new Error("An employee order record is missing its database order ID.");
    const prior = byId.get(id);
    if (prior && stableSerialize(prior) !== stableSerialize(order)) {
      throw new Error(`Conflicting employee order records were found for ${id}.`);
    }
    if (prior) return false;
    byId.set(id, order);
    return true;
  });
}

function deduplicateSalesRecords(records) {
  if (!Array.isArray(records)) throw new Error("Canonical sales records are unavailable.");
  const byOrderId = new Map();
  return records.filter((record) => {
    if (!record || typeof record !== "object") throw new Error("A sales record is malformed.");
    const orderId = record.order_id;
    if (typeof orderId !== "string" || !orderId.trim()) {
      throw new Error("A sales record is missing its database order ID.");
    }
    const prior = byOrderId.get(orderId);
    if (prior && stableSerialize(prior) !== stableSerialize(record)) {
      throw new Error(`Conflicting duplicate sales records were found for ${orderId}.`);
    }
    if (prior) return false;
    byOrderId.set(orderId, record);
    return true;
  });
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

function normalizeSalesRecord(record, paymentOrder) {
  const snapshot = Array.isArray(record.items_snapshot) ? record.items_snapshot : null;
  const items = snapshot?.map((item) => ({
    ...item,
    productId: item.productId ?? item.menuItemId ?? item.item_id ?? null,
    menuItemId: item.menuItemId ?? item.productId ?? item.item_id ?? null,
    name: item.name ?? item.item_name_snapshot ?? null,
    variantId: item.variantId ?? item.variant_id ?? null,
    variant: item.variant ?? item.variant_name_snapshot ?? null,
    unitPrice: item.unitPrice ?? item.unit_price ?? item.finalUnitPrice ?? item.price,
    finalUnitPrice: item.finalUnitPrice ?? item.unitPrice ?? item.unit_price ?? item.price,
    selectedOptions: item.selectedOptions ?? item.options ?? [],
  }));
  const normalized = {
    ...record,
    id: record.order_no,
    orderId: record.order_id,
    order_id: record.order_id,
    orderNo: record.order_no,
    orderStatus: "Completed",
    order_status: "Completed",
    completedAt: record.completed_at,
    completed_at: record.completed_at,
    orderType: record.order_type,
    order_type: record.order_type,
    orderSource: record.order_source,
    order_source: record.order_source,
    subtotal: record.subtotal,
    discount_amount: record.discount_amount,
    deliveryFee: record.delivery_fee,
    delivery_fee: record.delivery_fee,
    total: record.total_amount,
    total_amount: record.total_amount,
    items,
    paymentMethod: paymentOrder?.paymentMethod ?? null,
    payment_method: paymentOrder?.paymentMethod ?? null,
    paymentStatus: paymentOrder?.paymentStatus ?? null,
    payment_status: paymentOrder?.paymentStatus ?? null,
  };
  if (Object.prototype.hasOwnProperty.call(record, "delivery_fee_confirmed")) {
    normalized.delivery_fee_confirmed = record.delivery_fee_confirmed;
    normalized.deliveryFeeConfirmed = record.delivery_fee_confirmed;
  }
  return normalized;
}

function errorMessage(error, fallback) {
  return error instanceof Error ? error.message : fallback;
}

export async function loadReportingData({ startDate, endDate } = {}) {
  const [salesResult, expensesResult, employeeOrdersResult] = await Promise.allSettled([
    loadSalesRecords({ startDate, endDate }),
    listExpenses(),
    loadEmployeeOrders(),
  ]);
  if (salesResult.status === "rejected") throw salesResult.reason;

  const savedSalesRecords = deduplicateSalesRecords(salesResult.value);
  let paymentOrders = [];
  let paymentError = "";
  if (employeeOrdersResult.status === "rejected") {
    paymentError = errorMessage(employeeOrdersResult.reason, "Verified payment information could not be loaded.");
  } else {
    try {
      paymentOrders = deduplicateOrders(employeeOrdersResult.value);
    } catch (error) {
      paymentError = errorMessage(error, "Verified payment information is invalid.");
    }
  }
  const paymentsByOrderId = new Map(
    paymentOrders.map((order) => [getOrderId(order), order]),
  );
  let expenses = [];
  let expenseError = "";
  if (expensesResult.status === "rejected") {
    expenseError = errorMessage(expensesResult.reason, "Expense records could not be loaded.");
  } else {
    try {
      if (!Array.isArray(expensesResult.value)) {
        throw new Error("Canonical expense records are unavailable.");
      }
      expenses = expensesResult.value.map(normalizeExpense);
    } catch (error) {
      expenseError = errorMessage(error, "Expense records are invalid.");
    }
  }

  const salesRecords = savedSalesRecords.map((record) => {
    const paymentOrder = paymentsByOrderId.get(record.order_id);
    return {
      ...record,
      payment_method: paymentOrder?.paymentMethod ?? null,
      payment_status: paymentOrder?.paymentStatus ?? null,
    };
  });

  return {
    salesRecords,
    orders: salesRecords.map((record) => normalizeSalesRecord(
      record,
      paymentsByOrderId.get(record.order_id),
    )),
    expenses,
    payments: [],
    paymentDataAvailable: !paymentError,
    paymentError,
    expenseError,
  };
}

export { deduplicateSalesRecords, normalizeSalesRecord };
