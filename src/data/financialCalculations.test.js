import { describe, expect, it } from "vitest";
import {
  calculateFinancialMetrics,
  filterOrdersByRecognitionDate,
  filterCompletedOrders,
  getBestSellingProducts,
  getBusinessDateKey,
  getCollectedPayments,
  getConfirmedDeliveryFee,
  getEstimatedNetIncome,
  getGrossItemSales,
  getAverageOrderValue,
  getOutstandingBalances,
  getPaymentMethodBreakdown,
  getPendingGcashPayments,
  getTotalExpenses,
} from "./financialCalculations";

const completedOrder = (overrides = {}) => ({
  order_id: "order-1",
  order_status: "Completed",
  completed_at: "2026-12-03T16:00:00.000Z",
  total_amount: 300,
  delivery_fee: 50,
  delivery_fee_confirmed: true,
  items: [{ productId: "product-1", name: "Tako", unit_price: 100, quantity: 2 }],
  ...overrides,
});

const payment = (overrides = {}) => ({
  payment_id: "payment-1",
  order_id: "order-1",
  payment_method: "GCash",
  payment_status: "Pending Verification",
  amount: 200,
  created_at: "2026-12-04T02:00:00.000Z",
  ...overrides,
});

describe("financial calculation layer", () => {
  it("filters completed orders and excludes cancelled orders", () => {
    const metrics = calculateFinancialMetrics({
      startDate: "2026-12-04",
      endDate: "2026-12-04",
      orders: [completedOrder(), completedOrder({ order_id: "cancelled", order_status: "Cancelled" })],
    });
    expect(metrics.completedOrders).toHaveLength(1);
    expect(metrics.grossItemSales).toMatchObject({ value: 200, available: true });
  });

  it("uses completed_at and inclusive Manila date boundaries", () => {
    const before = completedOrder({ completed_at: "2026-12-03T15:59:59.999Z" });
    const atMidnight = completedOrder({ completed_at: "2026-12-03T16:00:00.000Z" });
    expect(getBusinessDateKey(before.completed_at)).toBe("2026-12-03");
    expect(getBusinessDateKey(atMidnight.completed_at)).toBe("2026-12-04");
    expect(filterOrdersByRecognitionDate([before, atMidnight], "2026-12-04", "2026-12-04")).toMatchObject({
      orders: [atMidnight],
      available: true,
    });
  });

  it("rejects conflicting completion and delivery-confirmation aliases", () => {
    expect(filterOrdersByRecognitionDate([
      completedOrder({ completedAt: "2026-12-04T00:00:00Z", completed_at: "2026-12-04T01:00:00Z" }),
    ], "2026-12-04", "2026-12-04")).toMatchObject({ available: false, orders: [], issues: [expect.stringContaining("completedAt and completed_at conflict")] });
    expect(getConfirmedDeliveryFee(completedOrder({
      order_type: "Delivery",
      deliveryFeeConfirmed: true,
      delivery_fee_confirmed: false,
    })).issues.join(" ")).toContain("aliases conflict");
  });

  it("rejects null, invalid, and timezone-less datetime values", () => {
    expect(getBusinessDateKey(null)).toBeNull();
    expect(getBusinessDateKey("2026-02-30")).toBeNull();
    expect(getBusinessDateKey("2026-12-04T00:00:00")).toBeNull();
    expect(filterOrdersByRecognitionDate([completedOrder({ completed_at: "invalid" })], "2026-12-04", "2026-12-04")).toMatchObject({ available: false });
    expect(filterOrdersByRecognitionDate([completedOrder({ completed_at: "2026-12-04T00:00:00" })], "2026-12-04", "2026-12-04")).toMatchObject({ available: false, orders: [] });
  });

  it("rejects null and undefined order collections without partial results", () => {
    expect(filterCompletedOrders(null)).toMatchObject({ value: null, orders: [], available: false, issues: expect.any(Array) });
    expect(filterCompletedOrders(undefined)).toMatchObject({ value: null, orders: [], available: false, issues: expect.any(Array) });
    expect(filterCompletedOrders("malformed")).toMatchObject({ value: null, orders: [], available: false, issues: expect.any(Array) });
    expect(filterOrdersByRecognitionDate(null, "2026-12-04", "2026-12-04")).toMatchObject({ value: null, orders: [], available: false });
    expect(filterOrdersByRecognitionDate(undefined, "2026-12-04", "2026-12-04")).toMatchObject({ value: null, orders: [], available: false });
    expect(filterOrdersByRecognitionDate({ malformed: true }, "2026-12-04", "2026-12-04")).toMatchObject({ value: null, orders: [], available: false });
    expect(getBestSellingProducts(undefined, "2026-12-04", "2026-12-04")).toMatchObject({ products: [], available: false });
    expect(calculateFinancialMetrics({ orders: null, startDate: "2026-12-04", endDate: "2026-12-04" }).grossItemSales).toMatchObject({ value: null, available: false });
  });

  it("preserves valid empty and valid filtered collection shapes", () => {
    expect(filterCompletedOrders([])).toEqual([]);
    expect(filterOrdersByRecognitionDate([], "2026-12-04", "2026-12-04")).toEqual({ orders: [], available: true, issues: [] });
    expect(filterCompletedOrders([completedOrder(), completedOrder({ order_status: "Cancelled" })])).toHaveLength(1);
  });

  it("preserves promotional snapshot prices and counts option extras once", () => {
    const order = completedOrder({
      items: [{
        productId: "product-1",
        finalUnitPrice: 80,
        quantity: 2,
        selectedOptions: [{ optionId: "option-1", extraPrice: 15, quantity: 1 }],
      }],
    });
    expect(getGrossItemSales(order)).toMatchObject({ value: 190, available: true });
  });

  it("prefers an authoritative item snapshot subtotal and rejects negative values", () => {
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: 100, quantity: 2, subtotal: 230, selectedOptions: [{ extraPrice: 15 }] }] }))).toMatchObject({ value: 230, available: true });
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: -1, quantity: 1 }] }))).toMatchObject({ value: null, available: false });
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: 1, quantity: 1, selectedOptions: [{ extraPrice: -1 }] }] }))).toMatchObject({ value: null, available: false });
    expect(getGrossItemSales(completedOrder({ items: [{ subtotal: "invalid", unitPrice: 100, quantity: 1 }] }))).toMatchObject({ value: null, available: false });
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: "invalid", finalUnitPrice: 80, quantity: 1 }] }))).toMatchObject({ value: null, available: false });
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: 1, quantity: -1 }] }))).toMatchObject({ value: null, available: false });
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: 1, quantity: 1, selectedOptions: [{ extraPrice: 1, quantity: -1 }] }] }))).toMatchObject({ value: null, available: false });
  });

  it("requires a confirmed delivery fee on an actual Delivery order", () => {
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Delivery" }))).toMatchObject({ value: 50, available: true });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Delivery", delivery_fee_confirmed: false }))).toMatchObject({ value: 0, available: true });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Delivery", delivery_fee_confirmed: undefined }))).toMatchObject({ available: false });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Pickup", delivery_fee_confirmed: true, delivery_fee: 50 })).available).toBe(false);
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Pickup", delivery_fee_confirmed: true, delivery_fee: 0 }))).toMatchObject({ value: null, available: false });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Pickup", deliveryFeeConfirmed: false, delivery_fee_confirmed: true, delivery_fee: 0 }))).toMatchObject({ value: null, available: false });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Delivery", deliveryFeeConfirmed: true, delivery_fee_confirmed: false }))).toMatchObject({ value: null, available: false });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Delivery", deliveryFeeConfirmed: true, delivery_fee_confirmed: true }))).toMatchObject({ value: 50, available: true });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Pickup", delivery_fee: "invalid", delivery_fee_confirmed: false }))).toMatchObject({ value: null, available: false });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Delivery", delivery_fee: -1, delivery_fee_confirmed: true }))).toMatchObject({ value: null, available: false });
    expect(getConfirmedDeliveryFee(completedOrder({ order_type: "Delivery", delivery_fee: "invalid", delivery_fee_confirmed: true }))).toMatchObject({ value: null, available: false });
  });

  it("keeps discount and recognized-sales metrics unavailable", () => {
    const metrics = calculateFinancialMetrics({
      startDate: "2026-12-04",
      endDate: "2026-12-04",
      orders: [completedOrder({ discount_amount: 20 })],
    });
    expect(metrics.grossItemSales).toMatchObject({ value: 200, available: true });
    expect(metrics.discounts.available).toBe(false);
    expect(metrics.recognizedSales.available).toBe(false);
    expect(metrics.recognizedSales.issues.join(" ")).toContain("discount_amount semantics");
  });

  it("uses the latest attempt across all payment statuses for pending GCash", () => {
    expect(getPendingGcashPayments([
      payment({ payment_id: "old", created_at: "2026-12-04T01:00:00Z" }),
      payment({ payment_id: "new", payment_status: "Rejected", created_at: "2026-12-04T02:00:00Z" }),
    ])).toMatchObject({ value: 0, available: true });
    expect(getPendingGcashPayments([
      payment({ payment_id: "old", created_at: "2026-12-04T01:00:00Z" }),
      payment({ payment_id: "new", payment_status: "Paid", created_at: "2026-12-04T02:00:00Z" }),
    ])).toMatchObject({ value: 0, available: true });
  });

  it("rejects invalid and tied payment-attempt timestamps", () => {
    expect(getPendingGcashPayments([
      payment({ payment_id: "old", created_at: "2026-12-04T01:00:00Z" }),
      payment({ payment_id: "new", created_at: "invalid" }),
    ])).toMatchObject({ value: null, available: false });
    expect(getPendingGcashPayments([payment({ created_at: undefined })])).toMatchObject({ value: null, available: false });
    expect(getPendingGcashPayments([payment({ created_at: "invalid" })])).toMatchObject({ value: null, available: false });
    expect(getPendingGcashPayments([
      payment({ payment_id: "old", created_at: "2026-12-04T01:00:00Z" }),
      payment({ payment_id: "new", created_at: "2026-12-04T01:00:00Z" }),
    ])).toMatchObject({ value: null, available: false });
  });

  it("detects conflicting duplicate payment IDs and missing order IDs", () => {
    expect(getPendingGcashPayments([
      payment({ payment_id: "same", amount: 100 }),
      payment({ payment_id: "same", amount: 200 }),
    ])).toMatchObject({ value: null, available: false });
    expect(getPendingGcashPayments([payment({ order_id: undefined })]).issues.join(" ")).toContain("missing order_id");
    expect(getCollectedPayments(null)).toMatchObject({ value: null, available: false, issues: expect.any(Array) });
    expect(getCollectedPayments(undefined)).toMatchObject({ value: null, available: false, issues: expect.any(Array) });
    expect(getPendingGcashPayments(undefined)).toMatchObject({ value: null, available: false, issues: expect.any(Array) });
    expect(getPaymentMethodBreakdown(null)).toMatchObject({ value: null, available: false, methods: [], issues: expect.any(Array) });
    expect(getPaymentMethodBreakdown(undefined)).toMatchObject({ value: null, available: false, methods: [], issues: expect.any(Array) });
  });

  it("handles payment aliases and malformed paid records conservatively", () => {
    expect(getCollectedPayments([payment({ createdAt: "2026-12-04T01:00:00Z", created_at: "2026-12-04T02:00:00Z", payment_status: "Paid" })])).toMatchObject({ value: null, available: false });
    expect(getCollectedPayments([payment({ payment_status: "Paid", amount: "invalid" })])).toMatchObject({ value: null, available: false });
    expect(getCollectedPayments([payment({ payment_status: "Paid", payment_method: undefined })])).toMatchObject({ value: null, available: false });
    expect(getCollectedPayments([payment({ payment_status: "Paid", payment_method: "" })])).toMatchObject({ value: null, available: false });
    expect(getCollectedPayments([payment({ payment_status: "Paid", payment_method: "Maya" })])).toMatchObject({ value: null, available: false });
    expect(getCollectedPayments([payment({ payment_status: "Paid", paymentMethod: "Cash", payment_method: "GCash" })])).toMatchObject({ value: null, available: false });
    expect(getPaymentMethodBreakdown([payment({ payment_status: "Paid", payment_method: undefined })])).toMatchObject({ value: null, available: false, methods: [] });
    expect(getCollectedPayments([
      payment({ payment_id: "cash", order_id: "order-cash", payment_status: "Paid", payment_method: "Cash", amount: 50 }),
      payment({ payment_id: "gcash", order_id: "order-gcash", payment_status: "Paid", payment_method: "GCash", amount: 75 }),
    ])).toMatchObject({ value: 125, available: true });
    expect(getCollectedPayments([
      payment({ payment_id: "same", payment_status: "Paid" }),
      payment({ payment_id: "same", payment_status: "Paid" }),
    ])).toMatchObject({ value: 200, available: true });
  });

  it("documents current option quantity behavior and rejects missing option prices", () => {
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: 10, quantity: 1, selectedOptions: [{ quantity: 0 }] }] }))).toMatchObject({ value: null, available: false });
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: 10, quantity: 1, selectedOptions: [{ extraPrice: 2 }] }] }))).toMatchObject({ value: 12, available: true });
    expect(getGrossItemSales(completedOrder({ items: [{ unitPrice: 10, quantity: 1, selectedOptions: [{ extraPrice: 1, quantity: 0 }] }] }))).toMatchObject({ value: 10, available: true });
  });

  it("counts only the latest Paid attempt and never sums multiple unique Paid attempts", () => {
    expect(getCollectedPayments([
      payment({ payment_id: "rejected", payment_status: "Rejected", created_at: "2026-12-04T01:00:00Z" }),
      payment({ payment_id: "paid", payment_status: "Paid", amount: 200, created_at: "2026-12-04T02:00:00Z" }),
    ])).toMatchObject({ value: 200, available: true });
    expect(getCollectedPayments([
      payment({ payment_id: "paid-1", payment_status: "Paid", created_at: "2026-12-04T01:00:00Z" }),
      payment({ payment_id: "paid-2", payment_status: "Paid", created_at: "2026-12-04T02:00:00Z" }),
    ]).available).toBe(false);
  });

  it("filters expenses by expense_date and rejects malformed expense records", () => {
    expect(getTotalExpenses([
      { expense_date: "2026-12-04", amount: 30 },
      { expense_date: "2026-12-05", amount: 40 },
    ], "2026-12-04", "2026-12-04")).toMatchObject({ value: 30, available: true });
    expect(getTotalExpenses([{ expense_date: "2026-12-04", amount: -1 }], "2026-12-04", "2026-12-04")).toMatchObject({ value: null, available: false });
    expect(getTotalExpenses([{ expense_date: "invalid", amount: 1 }], "2026-12-04", "2026-12-04")).toMatchObject({ value: null, available: false });
    expect(getTotalExpenses([{ date: "2026-12-04", amount: 30 }], "2026-12-04", "2026-12-04")).toMatchObject({ value: null, available: false });
    expect(getTotalExpenses([{ expense_date: "2026-12-04", amount: 30 }, { expense_date: "2026-12-05", amount: 40 }], "2026-12-04", "2026-12-05")).toMatchObject({ value: 70, available: true });
  });

  it("standardizes unavailable collection results", () => {
    expect(getBestSellingProducts(null, "2026-12-04", "2026-12-04")).toMatchObject({ value: null, available: false, products: [], issues: expect.any(Array) });
    expect(getPaymentMethodBreakdown(null)).toMatchObject({ value: null, available: false, methods: [], issues: expect.any(Array) });
    expect(getPaymentMethodBreakdown([], { startDate: "2026-12-04", endDate: "2026-12-04" })).toMatchObject({ value: null, available: false, methods: [], issues: expect.any(Array) });
    const metrics = calculateFinancialMetrics({ orders: null, startDate: "2026-12-04", endDate: "2026-12-04" });
    expect(metrics.bestSellingProducts).toMatchObject({ value: null, available: false, products: [], issues: expect.any(Array) });
    expect(metrics.paymentMethodBreakdown).toMatchObject({ value: null, available: false, methods: [], issues: expect.any(Array) });
  });

  it("rejects malformed arithmetic inputs", () => {
    expect(getEstimatedNetIncome({ available: true, value: "100" }, { available: true, value: 20 })).toMatchObject({ value: null, available: false, issues: expect.any(Array) });
    expect(getEstimatedNetIncome({ available: true, value: Infinity }, { available: true, value: 20 })).toMatchObject({ value: null, available: false, issues: expect.any(Array) });
    expect(getEstimatedNetIncome({ available: true, value: 10 }, { available: true, value: 20 })).toMatchObject({ value: null, available: false });
    expect(getAverageOrderValue({ available: true, value: "100" }, [completedOrder()])).toMatchObject({ value: null, available: false, issues: expect.any(Array) });
    expect(getAverageOrderValue({ available: true, value: 100 }, [completedOrder()])).toMatchObject({ value: 100, available: true });
  });

  it("supports a valid empty reporting dataset", () => {
    const metrics = calculateFinancialMetrics({
      orders: [],
      payments: [],
      expenses: [],
      startDate: "2026-12-04",
      endDate: "2026-12-04",
    });
    expect(metrics.completedOrders).toEqual([]);
    expect(metrics.grossItemSales).toMatchObject({ value: 0, available: true });
    expect(metrics.totalExpenses).toMatchObject({ value: 0, available: true });
    expect(metrics.outstandingBalances).toMatchObject({ value: null, available: false });
  });

  it("filters best sellers by completion date and completed status", () => {
    const result = getBestSellingProducts([
      completedOrder(),
      completedOrder({ order_id: "cancelled", order_status: "Cancelled", items: [{ productId: "other", quantity: 99, unitPrice: 1 }] }),
      completedOrder({ order_id: "later", completed_at: "2026-12-05T16:00:00Z", items: [{ productId: "later", quantity: 99, unitPrice: 1 }] }),
    ], "2026-12-04", "2026-12-04");
    expect(result).toMatchObject({ available: true, products: [{ key: "product-1", quantity: 2 }] });
  });

  it("keeps payment breakdown unavailable for a period without an approved payment date rule", () => {
    expect(getPaymentMethodBreakdown([payment({ payment_status: "Paid" })], { startDate: "2026-12-04", endDate: "2026-12-04" }).available).toBe(false);
  });

  it("keeps outstanding balances unavailable", () => {
    expect(getOutstandingBalances([completedOrder()], [payment({ payment_status: "Paid" })])).toMatchObject({ available: false, value: null });
  });

  it("requires and validates a reporting period", () => {
    const metrics = calculateFinancialMetrics({ orders: [completedOrder()] });
    expect(metrics.recognizedSales).toMatchObject({ available: false, value: null });
    expect(filterOrdersByRecognitionDate([], "2026-02-30", "2026-12-04")).toMatchObject({ value: null, orders: [], available: false, issues: expect.any(Array) });
    expect(calculateFinancialMetrics({ startDate: "2026-02-30", endDate: "2026-12-04" }).totalExpenses.available).toBe(false);
    expect(calculateFinancialMetrics({ startDate: "2026-12-05", endDate: "2026-12-04" }).totalExpenses).toMatchObject({ value: null, available: false });
    expect(calculateFinancialMetrics({ startDate: "2026-12-04", endDate: "2026-12-99" }).totalExpenses).toMatchObject({ value: null, available: false });
  });
});
