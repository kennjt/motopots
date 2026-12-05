// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { loadReportingDataMock } = vi.hoisted(() => ({
  loadReportingDataMock: vi.fn(),
}));

vi.mock("../../data/reportingDataService", () => ({
  loadReportingData: loadReportingDataMock,
}));
vi.mock("../../data/menuData", () => ({
  formatMoney: (value) => `₱${Number(value).toFixed(2)}`,
}));
vi.mock("../common/Skeleton", () => ({
  Skeleton: ({ className }) => <div className={className} />,
}));

const { default: AdminSalesReports } = await import("./AdminSalesReports");

function localToday() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-PH", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date()).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const today = localToday();
const sale = (overrides = {}) => ({
  sales_record_id: "sale-1",
  order_id: "00000000-0000-4000-8000-000000000001",
  order_no: "120501",
  completed_at: `${today}T02:00:00Z`,
  order_type: "Pickup",
  subtotal: 100,
  discount_amount: 0,
  delivery_fee: 0,
  total_amount: 100,
  payment_method: "GCash",
  payment_status: "Paid",
  items_snapshot: [{
    productId: "item-1",
    name: "Tako",
    unitPrice: 100,
    quantity: 1,
  }],
  ...overrides,
});

function reportingData(records = [sale()], overrides = {}) {
  const salesRecords = records;
  const orders = salesRecords.map((record) => ({
    ...record,
    orderId: record.order_id,
    orderStatus: "Completed",
    order_status: "Completed",
    completedAt: record.completed_at,
    completed_at: record.completed_at,
    orderType: record.order_type,
    order_type: record.order_type,
    deliveryFee: record.delivery_fee,
    delivery_fee: record.delivery_fee,
    total: record.total_amount,
    total_amount: record.total_amount,
    items: record.items_snapshot,
    paymentStatus: record.payment_status,
    paymentMethod: record.payment_method,
  }));
  return {
    salesRecords,
    orders,
    expenses: [{
      id: "expense-1",
      expense_date: today,
      category: "Packaging",
      description: "Containers",
      employeeName: "Staff member",
      amount: 20,
    }],
    payments: [],
    paymentDataAvailable: true,
    paymentError: "",
    expenseError: "",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  loadReportingDataMock.mockReset();
  loadReportingDataMock.mockResolvedValue(reportingData());
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AdminSalesReports", () => {
  it("uses sales records for the table and validated financial metrics", async () => {
    render(<AdminSalesReports />);

    await waitFor(() => expect(screen.getByText("#120501")).toBeTruthy());
    expect(screen.getByText("Total Sales Transactions")).toBeTruthy();
    expect(screen.getByText("Gross Item Sales")).toBeTruthy();
    expect(screen.getByText("Discounts")).toBeTruthy();
    expect(screen.getByText("Delivery Fees")).toBeTruthy();
    expect(screen.getByText("Total Expenses")).toBeTruthy();
    expect(screen.getByText("Net Income")).toBeTruthy();
    expect(screen.getByText("Paid 1 · Unpaid 0 · Pending verification 0")).toBeTruthy();
    expect(screen.getAllByText("Tako × 1").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("₱100.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("₱20.00").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2);
    expect(loadReportingDataMock).toHaveBeenCalledWith({
      startDate: `${today.slice(0, 7)}-01`,
      endDate: today,
    });
  });

  it("loads the selected Manila date range and exports filtered sales rows to CSV", async () => {
    let csvBlob;
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      csvBlob = blob;
      return "blob:report";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    loadReportingDataMock.mockResolvedValue(reportingData([
      sale(),
      sale({
        sales_record_id: "sale-2",
        order_id: "00000000-0000-4000-8000-000000000002",
        order_no: "120502",
        items_snapshot: [],
      }),
    ]));
    render(<AdminSalesReports />);

    await waitFor(() => expect(screen.getByText("#120501")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Search order number"), { target: { value: "120502" } });
    expect(screen.queryByText("#120501")).toBeNull();
    expect(screen.getByText("#120502")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download CSV report" }));

    const csv = await csvBlob.text();
    expect(csv).toContain('"Sales Record ID"');
    expect(csv).toContain('"sale-2"');
    expect(csv).not.toContain('"sale-1"');
    expect(csv).toContain('"Discounts","Unavailable"');

    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(loadReportingDataMock).toHaveBeenLastCalledWith({
      startDate: today,
      endDate: today,
    }));
  });

  it("prints the displayed report as the PDF source", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    render(<AdminSalesReports />);
    await waitFor(() => expect(screen.getByText("#120501")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Print / Save as PDF" }));
    expect(print).toHaveBeenCalledOnce();
  });

  it("shows loading errors and retries without hiding successful empty records", async () => {
    loadReportingDataMock
      .mockRejectedValueOnce(new Error("RLS denied access"))
      .mockResolvedValueOnce(reportingData([]));
    render(<AdminSalesReports />);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("RLS denied access"));
    fireEvent.click(screen.getByRole("button", { name: "Retry loading report" }));
    await waitFor(() => expect(loadReportingDataMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText("No completed sales records found for the selected date range.")).toBeTruthy());
  });

  it("shows a clear empty state when an order-number search has no match", async () => {
    render(<AdminSalesReports />);
    await waitFor(() => expect(screen.getByText("#120501")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Search order number"), { target: { value: "missing" } });
    expect(screen.getByText("No sales records match this order number.")).toBeTruthy();
  });

  it("does not substitute zero when item snapshot financial data is invalid", async () => {
    loadReportingDataMock.mockResolvedValue(reportingData([
      sale({ items_snapshot: null }),
    ]));
    render(<AdminSalesReports />);

    await waitFor(() => expect(screen.getByText("#120501")).toBeTruthy());
    expect(screen.getByText("Gross Item Sales")).toBeTruthy();
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(3);
  });

  it("keeps sales available but marks expense and net income unavailable on expense authorization failure", async () => {
    loadReportingDataMock.mockResolvedValue(reportingData([sale()], {
      expenses: [],
      expenseError: "Only active owners can manage expenses.",
    }));
    render(<AdminSalesReports />);

    await waitFor(() => expect(screen.getByText("#120501")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toContain("Only active owners can manage expenses.");
    expect(screen.getByText("Net Income")).toBeTruthy();
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(2);
  });

  it("validates custom date ranges and does not query reversed dates", async () => {
    render(<AdminSalesReports />);
    await waitFor(() => expect(screen.getByText("#120501")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-12-09" } });

    expect(screen.getByRole("alert").textContent).toContain("start date must be on or before");
    await waitFor(() => expect(loadReportingDataMock).toHaveBeenCalledTimes(1));
  });
});
