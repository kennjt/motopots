export const BUSINESS_TIME_ZONE = "Asia/Manila";

const PAYMENT_STATUSES = Object.freeze({
  PAID: "Paid",
  PENDING_VERIFICATION: "Pending Verification",
  UNPAID: "Unpaid",
  REJECTED: "Rejected",
});
// Cash and GCash are the only methods currently evidenced by the checkout and
// employee payment workflows; production schema and historical records remain unverified.
const PAYMENT_METHODS = Object.freeze(["Cash", "GCash"]);
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP_ZONE_PATTERN = /(Z|[+-]\d{2}:?\d{2})$/i;
const dateKeyFormatter = new Intl.DateTimeFormat("en-PH", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function unavailable(issue) {
  return { value: null, available: false, issues: [issue] };
}

function numericValue(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readNumericField(record, aliases, label) {
  for (const alias of aliases) {
    if (!Object.prototype.hasOwnProperty.call(record ?? {}, alias)) continue;
    const raw = record[alias];
    if (raw === null || raw === undefined) continue;
    const value = numericValue(raw);
    return value === null
      ? unavailable(`${label} is invalid.`)
      : amountResult(value);
  }
  return { value: null, available: true, issues: [] };
}

function amountResult(value, issue) {
  return value === null || value === undefined
    ? unavailable(issue || "The financial value is unavailable.")
    : { value, available: true, issues: issue ? [issue] : [] };
}

function unavailableCollection(issue, property) {
  return { value: null, available: false, issues: [issue], [property]: [] };
}

function validMetricResult(metric, label, { nonnegative = true } = {}) {
  if (!metric || typeof metric !== "object" || metric.available !== true) {
    return unavailable(`${label} is unavailable.`);
  }
  if (typeof metric.value !== "number" || !Number.isFinite(metric.value)) {
    return unavailable(`${label} must contain a finite numeric value.`);
  }
  if (nonnegative && metric.value < 0) {
    return unavailable(`${label} cannot be negative.`);
  }
  return amountResult(metric.value);
}

function aliasedValue(record, primary, secondary) {
  const first = record?.[primary];
  const second = record?.[secondary];
  const firstPresent = first !== null && first !== undefined && first !== "";
  const secondPresent = second !== null && second !== undefined && second !== "";
  if (firstPresent && secondPresent && first !== second) return { conflict: true, value: null };
  return { conflict: false, value: firstPresent ? first : secondPresent ? second : null };
}

function addResult(total, result, label) {
  if (!result.available) {
    total.available = false;
    total.issues.push(...result.issues, `${label} is unavailable.`);
    return;
  }
  total.value += result.value;
}

function aggregateValues(records, getValue, label) {
  const result = { value: 0, available: true, issues: [] };
  records.forEach((record) => addResult(result, getValue(record), label));
  if (!result.available) result.value = null;
  return result;
}

function validDateKey(value) {
  if (typeof value !== "string" || !DATE_KEY_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function getReportingPeriod(startDate, endDate) {
  if (!validDateKey(startDate) || !validDateKey(endDate)) {
    return { available: false, issues: ["A real YYYY-MM-DD reporting period is required."] };
  }
  if (startDate > endDate) {
    return { available: false, issues: ["The reporting period start date must not be after the end date."] };
  }
  return { available: true, startDate, endDate, issues: [] };
}

function getOrderType(order) {
  return String(order?.orderType ?? order?.order_type ?? "").trim();
}

export function getOrderStatus(order) {
  return String(order?.orderStatus ?? order?.order_status ?? order?.status ?? "").trim();
}

export function isCompletedOrder(order) {
  return getOrderStatus(order) === "Completed";
}

export function isCancelledOrder(order) {
  return getOrderStatus(order) === "Cancelled";
}

export function getRecognitionDate(order) {
  const alias = aliasedValue(order, "completedAt", "completed_at");
  if (alias.conflict) return null;
  const value = alias.value;
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    if (DATE_KEY_PATTERN.test(value) && !validDateKey(value)) return null;
    if (value.includes("T") && !TIMESTAMP_ZONE_PATTERN.test(value)) return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getBusinessDateKey(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    if (DATE_KEY_PATTERN.test(value)) return validDateKey(value) ? value : null;
    if (value.includes("T") && !TIMESTAMP_ZONE_PATTERN.test(value)) return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = Object.fromEntries(
    dateKeyFormatter.formatToParts(date).map(({ type, value: part }) => [type, part]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function filterCompletedOrders(orders) {
  if (!Array.isArray(orders)) return { value: null, orders: [], available: false, issues: ["Order records are unavailable."] };
  return orders.filter(isCompletedOrder);
}

export function filterOrdersByRecognitionDate(orders, startDate, endDate) {
  const period = getReportingPeriod(startDate, endDate);
  if (!period.available) return { value: null, orders: [], available: false, issues: period.issues };
  const completed = filterCompletedOrders(orders);
  if (!Array.isArray(completed)) return completed;
  const issues = [];
  const filtered = completed.filter((order) => {
    if (aliasedValue(order, "completedAt", "completed_at").conflict) {
      issues.push("Completion timestamp aliases completedAt and completed_at conflict.");
      return false;
    }
    const dateKey = getBusinessDateKey(getRecognitionDate(order));
    if (dateKey === null) {
      issues.push("A completed order has no valid completion timestamp.");
      return false;
    }
    return dateKey >= startDate && dateKey <= endDate;
  });
  return { orders: filtered, available: issues.length === 0, issues };
}

function getItemQuantity(item) {
  const quantity = numericValue(item?.quantity);
  return quantity !== null && quantity > 0
    ? amountResult(quantity)
    : unavailable("An order-item quantity must be greater than zero.");
}

function getSnapshotUnitPrice(item) {
  const result = readNumericField(item, ["unitPrice", "unit_price", "finalUnitPrice", "price"], "An order-item snapshot price");
  if (!result.available) return result;
  return result.value === null || result.value < 0
    ? unavailable("An order-item snapshot price is invalid or unavailable.")
    : result;
}

function getOptionTotal(item) {
  const options = item?.selectedOptions ?? item?.options ?? [];
  if (!Array.isArray(options)) return unavailable("Order-item options are invalid.");
  let total = 0;
  for (const option of options) {
    const extraPriceResult = readNumericField(option, ["extraPrice", "extra_price", "extraPriceSnapshot"], "An order-item option price");
    if (!extraPriceResult.available) return extraPriceResult;
    if (extraPriceResult.value === null) return unavailable("An order-item option price is unavailable.");
    const extraPrice = extraPriceResult.value;
    // A valid option without a quantity represents one selected option.
    const optionQuantity = numericValue(option?.quantity ?? 1);
    if (extraPrice === null || extraPrice < 0 || optionQuantity === null || optionQuantity < 0) {
      return unavailable("An order-item option price or quantity is invalid.");
    }
    total += extraPrice * optionQuantity;
  }
  return amountResult(total);
}

export function getItemRevenue(item) {
  const quantity = getItemQuantity(item);
  if (!quantity.available) return quantity;
  const snapshotSubtotalResult = readNumericField(item, ["subtotal", "itemSubtotal", "lineTotal"], "An order-item snapshot subtotal");
  if (!snapshotSubtotalResult.available) return snapshotSubtotalResult;
  if (snapshotSubtotalResult.value !== null) {
    return snapshotSubtotalResult.value >= 0
      ? snapshotSubtotalResult
      : unavailable("An order-item snapshot subtotal cannot be negative.");
  }
  const unitPrice = getSnapshotUnitPrice(item);
  if (!unitPrice.available) return unitPrice;
  const options = getOptionTotal(item);
  if (!options.available) return options;
  const revenue = (unitPrice.value + options.value) * quantity.value;
  return revenue >= 0 ? amountResult(revenue) : unavailable("An order-item revenue cannot be negative.");
}

export function getGrossItemSales(order) {
  if (!Array.isArray(order?.items)) return unavailable("Order items are unavailable.");
  return aggregateValues(order.items, getItemRevenue, "Gross item sales");
}

export function getDiscountAmount() {
  return unavailable("discount_amount semantics are not verified and are not subtracted.");
}

export function getConfirmedDeliveryFee(order) {
  const feeResult = readNumericField(order, ["deliveryFee", "delivery_fee"], "The delivery fee");
  if (!feeResult.available) return feeResult;
  const rawFee = feeResult.value;
  const confirmation = aliasedValue(order, "deliveryFeeConfirmed", "delivery_fee_confirmed");
  if (confirmation.conflict) return unavailable("Delivery-fee confirmation aliases conflict.");
  const confirmed = confirmation.value;
  if (getOrderType(order) !== "Delivery") {
    return confirmed === true || (rawFee !== null && rawFee !== 0)
      ? unavailable("A delivery fee is present on a non-Delivery order.")
      : amountResult(0);
  }
  if (confirmed === false) return amountResult(0);
  if (confirmed !== true) return unavailable("Delivery-fee confirmation is unavailable.");
  return rawFee === null || rawFee < 0
    ? unavailable("A confirmed delivery fee is invalid.")
    : amountResult(rawFee);
}

export function getRecognizedSales(order) {
  if (!isCompletedOrder(order)) return amountResult(0);
  const gross = getGrossItemSales(order);
  if (!gross.available) return gross;
  return unavailable("Recognized sales are unavailable until discount_amount semantics are verified.");
}

export function getUnclassifiedAdjustments(order) {
  const fields = ["refundAmount", "refundedAmount", "adjustmentAmount", "refund_amount", "adjustment_amount"];
  const present = fields.filter((field) => Object.prototype.hasOwnProperty.call(order ?? {}, field));
  return present.length
    ? unavailable(`Unclassified adjustment fields are present: ${present.join(", ")}.`)
    : amountResult(0);
}

export function getOrderTotal() {
  return unavailable("Outstanding balances are disabled until total and adjustment semantics are verified.");
}

function paymentId(payment) {
  return String(payment?.paymentId ?? payment?.payment_id ?? "").trim();
}

function paymentOrderId(payment) {
  return String(payment?.orderId ?? payment?.order_id ?? "").trim();
}

function getPaymentStatus(payment) {
  return String(payment?.paymentStatus ?? payment?.payment_status ?? "").trim();
}

function getPaymentMethod(payment) {
  const result = getPaymentMethodResult(payment);
  return result.available ? result.value : null;
}

function getPaymentMethodResult(payment) {
  const alias = aliasedValue(payment, "paymentMethod", "payment_method");
  if (alias.conflict) return unavailable("Payment-method aliases conflict.");
  if (typeof alias.value !== "string" || !alias.value.trim()) {
    return unavailable("A payment method is missing or invalid.");
  }
  const value = alias.value.trim();
  return PAYMENT_METHODS.includes(value)
    ? { value, available: true, issues: [] }
    : unavailable(`Payment method ${value} is not recognized.`);
}

function getPaymentAmount(payment) {
  const value = numericValue(payment?.amount);
  return value === null || value < 0
    ? unavailable("A payment amount is unavailable or invalid.")
    : amountResult(value);
}

// Attempt ordering uses payment.created_at, exposed as createdAt by the RPC.
// paid_at is a settlement timestamp, not an attempt timestamp, so it is never a fallback.
function getAttemptTimestamp(payment) {
  const alias = aliasedValue(payment, "createdAt", "created_at");
  if (alias.conflict) return null;
  const raw = alias.value;
  if (typeof raw !== "string" || !raw || !TIMESTAMP_ZONE_PATTERN.test(raw)) return null;
  const value = new Date(raw).getTime();
  return Number.isFinite(value) ? value : null;
}

function paymentFingerprint(payment) {
  return JSON.stringify({
    orderId: paymentOrderId(payment),
    paymentMethod: getPaymentMethod(payment),
    paymentStatus: getPaymentStatus(payment),
    amount: payment?.amount ?? null,
    createdAt: payment?.createdAt ?? payment?.created_at ?? null,
    paidAt: payment?.paidAt ?? payment?.paid_at ?? null,
    clientSubmissionId: payment?.clientSubmissionId ?? payment?.client_submission_id ?? null,
  });
}

function normalizePayments(payments) {
  if (!Array.isArray(payments)) return { records: [], allRecords: [], available: false, issues: ["Payment records are unavailable."] };
  const byId = new Map();
  const records = [];
  const issues = [];
  payments.forEach((payment) => {
    if (!paymentOrderId(payment)) issues.push("A payment record is missing order_id.");
    const id = paymentId(payment);
    if (!id) {
      records.push(payment);
      return;
    }
    const prior = byId.get(id);
    if (!prior) {
      byId.set(id, payment);
      records.push(payment);
    } else if (paymentFingerprint(prior) !== paymentFingerprint(payment)) {
      issues.push(`Payment ID ${id} has conflicting duplicate records.`);
    }
  });
  return { records, available: issues.length === 0, issues };
}

function latestPaymentAttempts(payments) {
  const normalized = normalizePayments(payments);
  const groups = new Map();
  normalized.records.forEach((payment) => {
    const orderId = paymentOrderId(payment);
    if (!orderId) return;
    const records = groups.get(orderId) || [];
    records.push(payment);
    groups.set(orderId, records);
  });
  const latest = [];
  const issues = [...normalized.issues];
  groups.forEach((records, orderId) => {
    if (records.length === 1) {
      if (getAttemptTimestamp(records[0]) === null) {
        issues.push(`Payment attempt timestamp is unavailable for order ${orderId}.`);
        return;
      }
      latest.push(records[0]);
      return;
    }
    const timestamps = records.map(getAttemptTimestamp);
    if (timestamps.some((timestamp) => timestamp === null)) {
      issues.push(`Payment attempt ordering is unavailable for order ${orderId}.`);
      return;
    }
    if (new Set(timestamps).size !== timestamps.length) {
      issues.push(`Payment attempt timestamps are tied for order ${orderId}.`);
      return;
    }
    const latestIndex = timestamps.reduce(
      (best, timestamp, index) => (timestamp > timestamps[best] ? index : best),
      0,
    );
    latest.push(records[latestIndex]);
  });
  return { records: latest, available: issues.length === 0, issues, allRecords: normalized.records };
}

function paymentPeriodUnavailable() {
  return unavailable("Payment reporting date semantics are not approved; collections cannot be assigned to this period.");
}

function hasMultiplePaidAttempts(records) {
  const counts = new Map();
  if (!Array.isArray(records)) return [];
  records.forEach((payment) => {
    if (getPaymentStatus(payment) !== PAYMENT_STATUSES.PAID) return;
    const orderId = paymentOrderId(payment);
    counts.set(orderId, (counts.get(orderId) || 0) + 1);
  });
  return [...counts.entries()].filter(([, count]) => count > 1).map(([orderId]) => orderId);
}

export function getCollectedPayments(payments, period = null) {
  if (period) return paymentPeriodUnavailable();
  const latest = latestPaymentAttempts(payments);
  const duplicateOrders = hasMultiplePaidAttempts(latest.allRecords);
  const result = { value: 0, available: latest.available && duplicateOrders.length === 0, issues: [...latest.issues] };
  duplicateOrders.forEach((orderId) => result.issues.push(`Multiple unique Paid attempts require review for order ${orderId}.`));
  latest.records.forEach((payment) => {
    if (getPaymentStatus(payment) !== PAYMENT_STATUSES.PAID) return;
    const method = getPaymentMethodResult(payment);
    if (!method.available) addResult(result, method, "Collected payments");
    addResult(result, getPaymentAmount(payment), "Collected payments");
  });
  if (!result.available) result.value = null;
  return result;
}

export function getPendingGcashPayments(payments, period = null) {
  if (period) return paymentPeriodUnavailable();
  const latest = latestPaymentAttempts(payments);
  const result = { value: 0, available: latest.available, issues: [...latest.issues] };
  latest.records.forEach((payment) => {
    if (getPaymentStatus(payment) !== PAYMENT_STATUSES.PENDING_VERIFICATION) return;
    if (getPaymentMethod(payment) !== "GCash") return;
    addResult(result, getPaymentAmount(payment), "Pending GCash payments");
  });
  if (!result.available) result.value = null;
  return result;
}

export function getOutstandingBalances() {
  return unavailable("Outstanding balances remain unavailable until total amount, payment, delivery-fee, and adjustment semantics are verified.");
}

function expenseDate(expense) {
  const value = expense?.expense_date;
  return typeof value === "string" && validDateKey(value) ? value : null;
}

export function getTotalExpenses(expenses, startDate, endDate) {
  const period = getReportingPeriod(startDate, endDate);
  if (!period.available) return unavailable(period.issues.join(" "));
  if (!Array.isArray(expenses)) return unavailable("Expense records are unavailable.");
  const inRange = [];
  const issues = [];
  expenses.forEach((expense) => {
    const date = expenseDate(expense);
    if (!date) {
      issues.push("An expense record has no valid expense_date.");
      return;
    }
    if (date >= startDate && date <= endDate) inRange.push(expense);
  });
  const result = aggregateValues(
    inRange,
    (expense) => {
      const value = numericValue(expense?.amount);
      return value === null || value < 0
        ? unavailable("An expense amount is unavailable or invalid.")
        : amountResult(value);
    },
    "Expenses",
  );
  result.issues.push(...issues);
  if (issues.length) {
    result.available = false;
    result.value = null;
  }
  return result;
}

export function getEstimatedNetIncome(recognizedSales, totalExpenses) {
  const sales = validMetricResult(recognizedSales, "Recognized sales");
  if (!sales.available) return unavailable("Estimated net income is unavailable until recognized sales are valid.");
  const expenses = validMetricResult(totalExpenses, "Total expenses");
  if (!expenses.available) return unavailable("Estimated net income is unavailable until total expenses are valid.");
  return unavailable("Estimated net income remains unavailable until delivery-fee and adjustment treatment is approved.");
}

export function getAverageOrderValue(recognizedSales, orders) {
  const completed = filterCompletedOrders(orders);
  if (!Array.isArray(completed)) return unavailable("Average order value is unavailable because order records are malformed.");
  if (!completed.length) return unavailable("Average order value is unavailable.");
  const sales = validMetricResult(recognizedSales, "Recognized sales");
  if (!sales.available) return unavailable("Average order value is unavailable until recognized sales are valid.");
  const value = sales.value / completed.length;
  return Number.isFinite(value) && value >= 0
    ? amountResult(value)
    : unavailable("Average order value is invalid.");
}

export function getBestSellingProducts(orders, startDate, endDate) {
  const filtered = filterOrdersByRecognitionDate(orders, startDate, endDate);
  if (!filtered.available) return { value: null, available: false, issues: filtered.issues, products: [] };
  const products = new Map();
  const result = { available: true, issues: [] };
  filtered.orders.forEach((order) => {
    if (!Array.isArray(order.items)) {
      result.available = false;
      result.issues.push("Best sellers are unavailable for an order without items.");
      return;
    }
    order.items.forEach((item) => {
      const key = String(item?.productId ?? item?.menuItemId ?? item?.item_id ?? item?.name ?? "").trim();
      const quantity = getItemQuantity(item);
      const revenue = getItemRevenue(item);
      if (!key || !quantity.available || !revenue.available) {
        result.available = false;
        result.issues.push("A best-seller item has missing or invalid snapshot data.");
        return;
      }
      const current = products.get(key) || { key, name: item.name || "Menu item", quantity: 0, sales: 0 };
      current.quantity += quantity.value;
      current.sales += revenue.value;
      products.set(key, current);
    });
  });
  return {
    ...(result.available ? {} : { value: null }),
    ...result,
    products: result.available
      ? [...products.values()].sort((left, right) => right.quantity - left.quantity)
      : [],
  };
}

export function getPaymentMethodBreakdown(payments, period = null) {
  if (period) return unavailableCollection("Payment reporting date semantics are not approved; payment breakdown cannot be assigned to this period.", "methods");
  const latest = latestPaymentAttempts(payments);
  const duplicateOrders = hasMultiplePaidAttempts(latest.allRecords);
  const result = { available: latest.available && duplicateOrders.length === 0, issues: [...latest.issues], methods: [] };
  duplicateOrders.forEach((orderId) => result.issues.push(`Multiple unique Paid attempts require review for order ${orderId}.`));
  const methods = new Map();
  latest.records.forEach((payment) => {
    if (getPaymentStatus(payment) !== PAYMENT_STATUSES.PAID) return;
    const methodResult = getPaymentMethodResult(payment);
    if (!methodResult.available) {
      result.available = false;
      result.issues.push(...methodResult.issues);
      return;
    }
    const method = methodResult.value;
    const amount = getPaymentAmount(payment);
    if (!amount.available) {
      result.available = false;
      result.issues.push(...amount.issues);
      return;
    }
    const current = methods.get(method) || { method, count: 0, amount: 0 };
    current.count += 1;
    current.amount += amount.value;
    methods.set(method, current);
  });
  result.methods = result.available
    ? [...methods.values()].sort((left, right) => right.amount - left.amount)
    : [];
  return result.available ? result : { value: null, ...result, methods: [] };
}

function unavailableMetrics(periodIssues) {
  const metric = unavailable(periodIssues.join(" "));
  return {
    completedOrders: [],
    grossItemSales: metric,
    discounts: unavailable("Discount semantics are not verified."),
    recognizedSales: unavailable("Recognized sales require verified discount semantics."),
    confirmedDeliveryFees: metric,
    unclassifiedAdjustments: metric,
    collectedPayments: paymentPeriodUnavailable(),
    pendingGcashPayments: paymentPeriodUnavailable(),
    outstandingBalances: getOutstandingBalances(),
    totalExpenses: metric,
    estimatedNetIncome: unavailable("Estimated net income is unavailable."),
    averageOrderValue: unavailable("Average order value is unavailable."),
    bestSellingProducts: { value: null, available: false, issues: periodIssues, products: [] },
    paymentMethodBreakdown: { value: null, available: false, issues: periodIssues, methods: [] },
  };
}

export function calculateFinancialMetrics(options = {}) {
  const hasOrders = Object.prototype.hasOwnProperty.call(options, "orders");
  const hasPayments = Object.prototype.hasOwnProperty.call(options, "payments");
  const hasExpenses = Object.prototype.hasOwnProperty.call(options, "expenses");
  const orders = hasOrders ? options.orders : [];
  const payments = hasPayments ? options.payments : [];
  const expenses = hasExpenses ? options.expenses : [];
  const { startDate, endDate } = options;
  if ((hasOrders && !Array.isArray(orders)) || (hasPayments && !Array.isArray(payments))) {
    return unavailableMetrics(["Order or payment records are malformed."]);
  }
  const period = getReportingPeriod(startDate, endDate);
  if (!period.available) return unavailableMetrics(period.issues);
  const filtered = filterOrdersByRecognitionDate(orders, startDate, endDate);
  if (!filtered.available) return unavailableMetrics(filtered.issues);
  const completedOrders = filtered.orders;
  const grossItemSales = aggregateValues(completedOrders, getGrossItemSales, "Gross item sales");
  const recognizedSales = aggregateValues(completedOrders, getRecognizedSales, "Recognized sales");
  const discounts = aggregateValues(completedOrders, getDiscountAmount, "Discounts");
  const deliveryFees = aggregateValues(completedOrders, getConfirmedDeliveryFee, "Confirmed delivery fees");
  const unclassifiedAdjustments = aggregateValues(completedOrders, getUnclassifiedAdjustments, "Unclassified adjustments");
  const totalExpenses = getTotalExpenses(expenses, startDate, endDate);
  return {
    completedOrders,
    grossItemSales,
    discounts,
    recognizedSales,
    confirmedDeliveryFees: deliveryFees,
    unclassifiedAdjustments,
    collectedPayments: paymentPeriodUnavailable(),
    pendingGcashPayments: paymentPeriodUnavailable(),
    outstandingBalances: getOutstandingBalances(),
    totalExpenses,
    estimatedNetIncome: getEstimatedNetIncome(recognizedSales, totalExpenses),
    averageOrderValue: getAverageOrderValue(recognizedSales, completedOrders),
    bestSellingProducts: getBestSellingProducts(orders, startDate, endDate),
    paymentMethodBreakdown: getPaymentMethodBreakdown(payments, period),
  };
}

export { PAYMENT_STATUSES };
