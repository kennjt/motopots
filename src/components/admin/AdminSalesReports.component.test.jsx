// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { loadReportingDataMock } = vi.hoisted(() => ({
  loadReportingDataMock: vi.fn(),
}));

vi.mock("../../data/reportingDataService", () => ({ loadReportingData: loadReportingDataMock }));
vi.mock("../../data/orderStorage", () => ({ formatOrderId: (value) => value || "unknown" }));
vi.mock("../../data/menuData", () => ({ formatMoney: (value) => `₱${Number(value).toFixed(2)}` }));
vi.mock("../common/Skeleton", () => ({ Skeleton: ({ className }) => <div className={className} /> }));
vi.mock("../../data/financialCalculations", () => ({
  calculateFinancialMetrics: vi.fn(({ orders }) => ({
    completedOrders: orders,
    grossItemSales: { value: 0, available: true, issues: [] },
    confirmedDeliveryFees: { value: 0, available: true, issues: [] },
    totalExpenses: { value: 0, available: true, issues: [] },
    recognizedSales: { value: null, available: false, issues: ["unavailable"] },
    estimatedNetIncome: { value: null, available: false, issues: ["unavailable"] },
    bestSellingProducts: { value: 0, available: true, products: [], issues: [] },
    paymentMethodBreakdown: { value: null, available: false, methods: [], issues: ["unavailable"] },
  })),
  getBusinessDateKey: (value) => {
    if (!(value instanceof Date)) return value;
    if (Number.isNaN(value.getTime())) return null;
    const parts = new Intl.DateTimeFormat("en-PH", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  },
  getGrossItemSales: () => ({ value: 0, available: true, issues: [] }),
  getOrderStatus: () => "Completed",
  getRecognitionDate: (order) => order?.completed_at ? new Date(order.completed_at) : null,
}));

const { default: AdminSalesReports } = await import("./AdminSalesReports");

const data = { orders: [], expenses: [], payments: [] };

beforeEach(() => {
  vi.clearAllMocks();
  loadReportingDataMock.mockReset();
  loadReportingDataMock.mockResolvedValue(data);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AdminSalesReports reliability", () => {
  it("exports Manila business dates and unavailable values for invalid timestamps", async () => {
    let csvBlob;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      csvBlob = blob;
      return "blob:report";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadReportingDataMock.mockResolvedValue({
      orders: [
        { order_id: "manila", order_status: "Completed", completed_at: "2026-12-03T16:30:00Z", items: [] },
        { order_id: "invalid", order_status: "Completed", completed_at: "invalid", items: [] },
        { order_id: "missing", order_status: "Completed", items: [] },
      ],
      expenses: [],
      payments: [],
    });
    render(<AdminSalesReports />);
    await waitFor(() => expect(screen.getByText("#manila")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Download CSV report" }));

    const csv = await csvBlob.text();
    expect(csv).toContain('"2026-12-04"');
    expect(csv.match(/"Unavailable"/g).length).toBeGreaterThanOrEqual(2);
  });

  it("escapes CSV punctuation, newlines, and formula-like values", async () => {
    let csvBlob;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      csvBlob = blob;
      return "blob:report";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadReportingDataMock.mockResolvedValue({
      orders: [],
      expenses: [{
        id: "expense-1",
        expense_date: "2026-12-04",
        category: "Meals, daily",
        description: "Said \"hello\"\nnext",
        employeeName: "=SUM(1,1)",
        amount: 10,
      }],
      payments: [],
    });
    render(<AdminSalesReports />);
    await waitFor(() => expect(screen.getByText("Meals, daily")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Download CSV report" }));

    const csv = await csvBlob.text();
    expect(csv).toContain('"Meals, daily"');
    expect(csv).toContain('"Said ""hello""\nnext"');
    expect(csv).toContain("'=SUM(1,1)");
    expect(csv).toContain('"Unavailable"');
  });

  it("shows an error and retries successfully", async () => {
    loadReportingDataMock
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce(data);
    render(<AdminSalesReports />);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("temporary failure"));
    fireEvent.click(screen.getByRole("button", { name: "Retry loading report" }));

    await waitFor(() => expect(loadReportingDataMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText("No completed orders found for the selected date range.")).toBeTruthy();
  });

  it("keeps retry failures as errors and disables retry while loading", async () => {
    let resolveRetry;
    loadReportingDataMock
      .mockRejectedValueOnce(new Error("initial failure"))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve; }));
    render(<AdminSalesReports />);

    await waitFor(() => expect(screen.getByRole("button", { name: "Retry loading report" })).toBeTruthy());
    const retry = screen.getByRole("button", { name: "Retry loading report" });
    fireEvent.click(retry);
    await waitFor(() => expect(retry.disabled).toBe(true));
    fireEvent.click(retry);
    expect(loadReportingDataMock).toHaveBeenCalledTimes(2);

    resolveRetry(Promise.reject(new Error("retry failure")));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("retry failure"));
    expect(screen.queryByText("No completed orders found for the selected date range.")).toBeNull();
  });

  it("clears the previous error while retry loading and restores it on failure", async () => {
    let resolveRetry;
    loadReportingDataMock
      .mockRejectedValueOnce(new Error("initial failure"))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve; }));
    render(<AdminSalesReports />);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("initial failure"));
    fireEvent.click(screen.getByRole("button", { name: "Retry loading report" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry loading report" }).disabled).toBe(true));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Report date range").parentElement.querySelector("[aria-busy='true']")).toBeTruthy();

    resolveRetry(Promise.reject(new Error("retry failure")));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("retry failure"));
  });

  it("does not allow an obsolete request to update a remounted report", async () => {
    let resolveOld;
    loadReportingDataMock.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }));
    const first = render(<AdminSalesReports />);
    await waitFor(() => expect(loadReportingDataMock).toHaveBeenCalledTimes(1));

    first.unmount();
    loadReportingDataMock.mockResolvedValueOnce({
      orders: [{ order_id: "new", order_status: "Completed", completed_at: "2026-12-04T00:00:00Z", items: [] }],
      expenses: [],
      payments: [],
    });
    render(<AdminSalesReports />);
    await waitFor(() => expect(screen.getByText("#new")).toBeTruthy());

    resolveOld({ orders: [{ order_id: "old", order_status: "Completed", completed_at: "2026-12-04T00:00:00Z", items: [] }], expenses: [], payments: [] });
    await Promise.resolve();
    expect(screen.getByText("#new")).toBeTruthy();
    expect(screen.queryByText("#old")).toBeNull();
  });

  it("does not allow an obsolete failed request to replace a newer successful report", async () => {
    let rejectOld;
    loadReportingDataMock.mockImplementationOnce(() => new Promise((resolve, reject) => {
      rejectOld = reject;
    }));
    const first = render(<AdminSalesReports />);
    await waitFor(() => expect(loadReportingDataMock).toHaveBeenCalledTimes(1));

    first.unmount();
    loadReportingDataMock.mockResolvedValueOnce({
      orders: [{ order_id: "new-success", order_status: "Completed", completed_at: "2026-12-04T00:00:00Z", items: [] }],
      expenses: [],
      payments: [],
    });
    render(<AdminSalesReports />);
    await waitFor(() => expect(screen.getByText("#new-success")).toBeTruthy());

    rejectOld(new Error("obsolete failure"));
    await Promise.resolve();
    expect(screen.getByText("#new-success")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
