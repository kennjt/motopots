import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadEmployeeOrdersMock, listExpensesMock } = vi.hoisted(() => ({
  loadEmployeeOrdersMock: vi.fn(),
  listExpensesMock: vi.fn(),
}));

vi.mock("./employeeOrderService", () => ({ loadEmployeeOrders: loadEmployeeOrdersMock }));
vi.mock("./expenseService", () => ({ listExpenses: listExpensesMock }));

const { loadReportingData } = await import("./reportingDataService");

const order = (overrides = {}) => ({
  orderId: "order-1",
  orderStatus: "Completed",
  completedAt: "2026-12-04T00:00:00Z",
  items: [],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  loadEmployeeOrdersMock.mockResolvedValue([order()]);
  listExpensesMock.mockResolvedValue([{ expense_id: "expense-1", expense_date: "2026-12-04", amount: 10 }]);
});

describe("reporting data boundary", () => {
  it("removes identical duplicate orders and preserves canonical expenses", async () => {
    loadEmployeeOrdersMock.mockResolvedValue([order(), order()]);

    await expect(loadReportingData()).resolves.toMatchObject({
      orders: [order()],
      expenses: [{ expense_id: "expense-1", expense_date: "2026-12-04", amount: 10 }],
      payments: [],
      paymentDataAvailable: false,
    });
  });

  it("rejects conflicting duplicate order IDs", async () => {
    loadEmployeeOrdersMock.mockResolvedValue([order(), order({ orderStatus: "Cancelled" })]);

    await expect(loadReportingData()).rejects.toThrow("Conflicting duplicate order records");
  });

  it.each([
    ["null order", [null], "canonical order record is malformed"],
    ["missing order ID", [order({ orderId: "" })], "missing its database order ID"],
    ["missing expense date", [order()], "missing a valid expense_date"],
    ["invalid expense date", [order()], "missing a valid expense_date"],
  ])("rejects %s", async (_label, records, message) => {
    if (_label.includes("expense")) {
      listExpensesMock.mockResolvedValue(records[0].orderId === "order-1"
        ? [{ expense_id: "expense-1", expense_date: _label === "invalid expense date" ? "invalid" : undefined, date: "2026-12-04", amount: 10 }]
        : []);
    } else {
      loadEmployeeOrdersMock.mockResolvedValue(records);
    }

    await expect(loadReportingData()).rejects.toThrow(message);
  });

  it("rejects order-service failures without returning partial data", async () => {
    loadEmployeeOrdersMock.mockRejectedValue(new Error("orders failed"));

    await expect(loadReportingData()).rejects.toThrow("orders failed");
  });

  it("rejects expense-service failures without returning partial data", async () => {
    listExpensesMock.mockRejectedValue(new Error("expenses failed"));

    await expect(loadReportingData()).rejects.toThrow("expenses failed");
  });

  it.each([
    ["null expense", [null]],
    ["non-object expense", ["malformed"]],
    ["invalid amount", [{ expense_date: "2026-12-04", amount: "invalid" }]],
    ["negative amount", [{ expense_date: "2026-12-04", amount: -1 }]],
  ])("rejects %s as a complete load failure", async (_label, expenses) => {
    listExpensesMock.mockResolvedValue(expenses);

    await expect(loadReportingData()).rejects.toThrow();
  });

  it("rejects a non-array expense service response", async () => {
    listExpensesMock.mockResolvedValue(null);

    await expect(loadReportingData()).rejects.toThrow("Canonical expense records are unavailable");
  });
});
