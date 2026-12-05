import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  loadEmployeeOrdersMock,
  listExpensesMock,
  loadSalesRecordsMock,
} = vi.hoisted(() => ({
  loadEmployeeOrdersMock: vi.fn(),
  listExpensesMock: vi.fn(),
  loadSalesRecordsMock: vi.fn(),
}));

vi.mock("./employeeOrderService", () => ({ loadEmployeeOrders: loadEmployeeOrdersMock }));
vi.mock("./expenseService", () => ({ listExpenses: listExpensesMock }));
vi.mock("./salesRecordsService", () => ({ loadSalesRecords: loadSalesRecordsMock }));

const { loadReportingData } = await import("./reportingDataService");

const sale = (overrides = {}) => ({
  sales_record_id: "sale-1",
  order_id: "order-1",
  order_no: "120501",
  completed_at: "2026-12-04T00:00:00Z",
  order_type: "Pickup",
  subtotal: 100,
  discount_amount: 0,
  delivery_fee: 0,
  total_amount: 100,
  items_snapshot: [{
    productId: "item-1",
    name: "Tako",
    unitPrice: 100,
    quantity: 1,
  }],
  payment_method: "Snapshot payment must not be trusted",
  payment_status: "Snapshot payment must not be trusted",
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  loadSalesRecordsMock.mockResolvedValue([sale()]);
  loadEmployeeOrdersMock.mockResolvedValue([{
    orderId: "order-1",
    paymentMethod: "GCash",
    paymentStatus: "Paid",
  }]);
  listExpensesMock.mockResolvedValue([{
    expense_id: "expense-1",
    expense_date: "2026-12-04",
    amount: 10,
  }]);
});

describe("reporting data boundary", () => {
  it("uses sales records as the only transaction source and attaches verified employee payment status", async () => {
    const result = await loadReportingData({
      startDate: "2026-12-04",
      endDate: "2026-12-04",
    });

    expect(loadSalesRecordsMock).toHaveBeenCalledWith({
      startDate: "2026-12-04",
      endDate: "2026-12-04",
    });
    expect(result.salesRecords).toEqual([sale({
      payment_method: "GCash",
      payment_status: "Paid",
    })]);
    expect(result.orders).toHaveLength(1);
    expect(result.orders[0]).toMatchObject({
      orderId: "order-1",
      order_status: "Completed",
      completed_at: "2026-12-04T00:00:00Z",
      items: [{
        productId: "item-1",
        menuItemId: "item-1",
        name: "Tako",
        unitPrice: 100,
        finalUnitPrice: 100,
      }],
      paymentStatus: "Paid",
      paymentMethod: "GCash",
    });
    expect(result.expenses).toHaveLength(1);
    expect(result.payments).toEqual([]);
    expect(loadEmployeeOrdersMock).toHaveBeenCalledOnce();
  });

  it("deduplicates identical records by order_id and rejects conflicting duplicates", async () => {
    loadSalesRecordsMock.mockResolvedValue([sale(), sale()]);
    await expect(loadReportingData()).resolves.toMatchObject({
      salesRecords: [expect.objectContaining({ order_id: "order-1" })],
      orders: [expect.objectContaining({ orderId: "order-1" })],
    });

    loadSalesRecordsMock.mockResolvedValue([
      sale(),
      sale({ total_amount: 101 }),
    ]);
    await expect(loadReportingData()).rejects.toThrow("Conflicting duplicate sales records");
  });

  it("does not fail sales reporting when the authorized expense workflow denies access", async () => {
    listExpensesMock.mockRejectedValue(new Error("Only active owners can manage expenses."));

    await expect(loadReportingData()).resolves.toMatchObject({
      salesRecords: [expect.objectContaining({ order_id: "order-1" })],
      expenses: [],
      expenseError: "Only active owners can manage expenses.",
    });
  });

  it("marks payment details unavailable if the verified employee source fails", async () => {
    loadEmployeeOrdersMock.mockRejectedValue(new Error("employee payments unavailable"));

    await expect(loadReportingData()).resolves.toMatchObject({
      orders: [expect.objectContaining({
        paymentMethod: null,
        paymentStatus: null,
      })],
      paymentDataAvailable: false,
      paymentError: "employee payments unavailable",
    });
  });

  it("marks malformed expense or payment data unavailable without losing sales records", async () => {
    listExpensesMock.mockResolvedValue([{
      expense_id: "expense-1",
      expense_date: "2026-12-04",
      amount: "invalid",
    }]);
    await expect(loadReportingData()).resolves.toMatchObject({
      salesRecords: [expect.objectContaining({ order_id: "order-1" })],
      expenses: [],
      expenseError: expect.stringContaining("invalid amount"),
    });

    listExpensesMock.mockResolvedValue([]);
    loadEmployeeOrdersMock.mockResolvedValue(null);
    await expect(loadReportingData()).resolves.toMatchObject({
      orders: [expect.objectContaining({ paymentStatus: null })],
      paymentDataAvailable: false,
      paymentError: expect.stringContaining("Canonical employee order records are unavailable"),
    });
  });

  it("rejects malformed sales data rather than fabricating a transaction", async () => {
    loadSalesRecordsMock.mockResolvedValue([{ ...sale(), order_id: null }]);
    await expect(loadReportingData()).rejects.toThrow("missing its database order ID");
  });

  it("rejects sales service failures instead of returning a success-shaped empty report", async () => {
    loadSalesRecordsMock.mockRejectedValue(new Error("RLS denied access"));
    await expect(loadReportingData()).rejects.toThrow("RLS denied access");
  });
});
