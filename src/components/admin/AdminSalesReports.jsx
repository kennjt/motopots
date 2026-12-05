import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  calculateFinancialMetrics,
  getGrossItemSales,
} from "../../data/financialCalculations";
import { loadReportingData } from "../../data/reportingDataService";
import { formatMoney } from "../../data/menuData";
import { Skeleton } from "../common/Skeleton";

const businessDateTimeFormatter = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  dateStyle: "medium",
  timeStyle: "short",
});
const businessDateFormatter = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function getToday() {
  const parts = Object.fromEntries(
    businessDateFormatter.formatToParts(new Date()).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function validDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function shiftDate(value, days) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function getPresetRange(preset, today) {
  const [year, month, day] = today.split("-").map(Number);
  if (preset === "Today") return [today, today];
  if (preset === "This Week") {
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return [shiftDate(today, weekday === 0 ? -6 : 1 - weekday), today];
  }
  if (preset === "This Month") return [`${today.slice(0, 7)}-01`, today];
  if (preset === "This Year") return [`${year}-01-01`, today];
  return null;
}

function metricText(metric) {
  return metric?.available === true ? formatMoney(metric.value) : "Unavailable";
}

function metricCsvValue(metric) {
  return metric?.available === true ? metric.value : "Unavailable";
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function itemsDescription(items) {
  if (!Array.isArray(items)) return "Unavailable";
  return items.map((item) => `${item?.name || "Menu item"} × ${item?.quantity ?? "Unavailable"}`).join("; ") || "No item snapshot";
}

function itemQuantity(items) {
  if (!Array.isArray(items)) return "Unavailable";
  const quantities = items.map((item) => Number(item?.quantity));
  if (quantities.some((quantity) => !Number.isFinite(quantity) || quantity <= 0)) return "Unavailable";
  return quantities.reduce((total, quantity) => total + quantity, 0);
}

function paymentStatusCounts(records) {
  return records.reduce((counts, record) => {
    if (record.payment_status === "Paid") counts.paid += 1;
    else if (record.payment_status === "Unpaid") counts.unpaid += 1;
    else if (record.payment_status === "Pending Verification") counts.pendingVerification += 1;
    else counts.unavailable += 1;
    return counts;
  }, { paid: 0, unpaid: 0, pendingVerification: 0, unavailable: 0 });
}

function downloadReportCsv(records, expenses, metrics, transactionCount, startDate, endDate) {
  const rows = [
    ["Sales report", `From ${startDate}`, `To ${endDate}`],
    [],
    ["Summary", "Value"],
    ["Total Sales Transactions", transactionCount],
    ["Gross Item Sales", metricCsvValue(metrics.grossItemSales)],
    ["Discounts", metricCsvValue(metrics.discounts)],
    ["Delivery Fees", metricCsvValue(metrics.confirmedDeliveryFees)],
    ["Total Expenses", metricCsvValue(metrics.totalExpenses)],
    ["Net Income", metricCsvValue(metrics.estimatedNetIncome)],
    [],
    ["Expenses", "Date", "Category", "Description", "Employee", "Amount"],
    ...expenses.map((expense) => [
      "",
      expense.expense_date,
      expense.category,
      expense.description,
      expense.employeeName,
      expense.amount,
    ]),
    [],
    [
      "Sales Record ID",
      "Order Number",
      "Completion Date",
      "Order Type",
      "Products Purchased",
      "Quantity",
      "Subtotal",
      "Discount",
      "Delivery Fee",
      "Total Amount",
      "Payment Method",
      "Payment Status",
    ],
    ...records.map((record) => [
      record.sales_record_id,
      record.order_no,
      record.completed_at,
      record.order_type,
      itemsDescription(record.items_snapshot),
      itemQuantity(record.items_snapshot),
      record.subtotal,
      record.discount_amount ?? "Unavailable",
      record.delivery_fee ?? "Unavailable",
      record.total_amount,
      record.payment_method || "Unavailable",
      record.payment_status || "Unavailable",
    ]),
  ];
  const csv = `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `sales-report-${startDate}-to-${endDate}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function MetricCard({ label, value, detail }) {
  return (
    <article className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
      <p className="mb-1 text-xs font-bold text-[#A1A1AA]">{label}</p>
      <p className="m-0 text-2xl font-extrabold text-[#F5F5F5]">{value}</p>
      <p className="mb-0 mt-1 text-xs text-[#777781]">{detail}</p>
    </article>
  );
}

export default function AdminSalesReports() {
  const [today] = useState(getToday);
  const [datePreset, setDatePreset] = useState("This Month");
  const [startDate, setStartDate] = useState(() => `${getToday().slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(getToday);
  const [search, setSearch] = useState("");
  const [data, setData] = useState({
    salesRecords: [],
    orders: [],
    expenses: [],
    payments: [],
    paymentDataAvailable: false,
    paymentError: "",
    expenseError: "",
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [rangeError, setRangeError] = useState("");
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  const hasValidRange = validDate(startDate) && validDate(endDate) && startDate <= endDate;

  const loadData = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    if (!hasValidRange) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError("");
    setData({
      salesRecords: [],
      orders: [],
      expenses: [],
      payments: [],
      paymentDataAvailable: false,
      paymentError: "",
      expenseError: "",
    });
    try {
      const loaded = await loadReportingData({ startDate, endDate });
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      setData(loaded);
      setLoadError("");
    } catch (error) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      setData({
        salesRecords: [],
        orders: [],
        expenses: [],
        payments: [],
        paymentDataAvailable: false,
        paymentError: "",
        expenseError: "",
      });
      setLoadError(error instanceof Error ? error.message : "The sales report could not be loaded.");
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) setLoading(false);
    }
  }, [endDate, hasValidRange, startDate]);

  useEffect(() => {
    mountedRef.current = true;
    const timer = window.setTimeout(loadData, 0);
    return () => {
      window.clearTimeout(timer);
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, [loadData]);

  const report = useMemo(() => {
    const metrics = calculateFinancialMetrics({
      orders: data.orders,
      payments: data.payments,
      expenses: data.expenses,
      startDate,
      endDate,
    });
    const records = data.salesRecords.filter((record) => (
      String(record.order_no ?? "").toLowerCase().includes(search.trim().toLowerCase())
    ));
    const expenses = data.expenses
      .filter((expense) => expense.expense_date >= startDate && expense.expense_date <= endDate)
      .sort((left, right) => right.expense_date.localeCompare(left.expense_date));
    const statuses = paymentStatusCounts(data.orders);
    const totalExpenses = data.expenseError
      ? { value: null, available: false, issues: [data.expenseError] }
      : metrics.totalExpenses;
    const estimatedNetIncome = data.expenseError
      ? { value: null, available: false, issues: [data.expenseError] }
      : metrics.estimatedNetIncome;
    return {
      metrics: { ...metrics, totalExpenses, estimatedNetIncome },
      records,
      expenses,
      transactionCount: data.salesRecords.length,
      statuses,
    };
  }, [data, endDate, search, startDate]);

  const selectPreset = (preset) => {
    const range = getPresetRange(preset, today);
    if (!range) return;
    setDatePreset(preset);
    setStartDate(range[0]);
    setEndDate(range[1]);
    setRangeError("");
  };

  const updateDate = (setter) => (event) => {
    const value = event.target.value;
    const nextStartDate = setter === setStartDate ? value : startDate;
    const nextEndDate = setter === setEndDate ? value : endDate;
    setter(value);
    setDatePreset("Custom");
    setRangeError(
      validDate(nextStartDate) && validDate(nextEndDate) && nextStartDate > nextEndDate
        ? "The start date must be on or before the end date."
        : "",
    );
  };

  const exportCsv = () => {
    downloadReportCsv(
      report.records,
      report.expenses,
      report.metrics,
      report.transactionCount,
      startDate,
      endDate,
    );
  };

  return (
    <section className="admin-page-shell admin-page-stack">
      <section aria-label="Report date range" className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap gap-2" aria-label="Date range presets">
          {["Today", "This Week", "This Month", "This Year"].map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={datePreset === preset}
              onClick={() => selectPreset(preset)}
              className={`min-h-9 rounded-lg border px-3 py-2 text-xs font-bold transition ${
                datePreset === preset
                  ? "border-[#E63946] bg-[#E63946] text-white"
                  : "border-white/10 text-[#D1D1D6] hover:bg-white/[0.05]"
              }`}
            >
              {preset}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={datePreset === "Custom"}
            onClick={() => setDatePreset("Custom")}
            className={`min-h-9 rounded-lg border px-3 py-2 text-xs font-bold transition ${
              datePreset === "Custom"
                ? "border-[#E63946] bg-[#E63946] text-white"
                : "border-white/10 text-[#D1D1D6] hover:bg-white/[0.05]"
            }`}
          >
            Custom Date Range
          </button>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[180px] flex-1 text-xs font-bold text-[#A1A1AA]">
            Start date
            <input
              type="date"
              value={startDate}
              max={today}
              onChange={updateDate(setStartDate)}
              className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60"
              required
            />
          </label>
          <label className="min-w-[180px] flex-1 text-xs font-bold text-[#A1A1AA]">
            End date
            <input
              type="date"
              value={endDate}
              max={today}
              onChange={updateDate(setEndDate)}
              className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60"
              required
            />
          </label>
          <label className="min-w-[220px] flex-1 text-xs font-bold text-[#A1A1AA]">
            Search order number
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search order number"
              className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60"
            />
          </label>
          <button
            type="button"
            disabled={!hasValidRange || loading || Boolean(loadError)}
            onClick={exportCsv}
            className="min-h-10 rounded-lg bg-[#E63946] px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-[#C92D3A] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Download CSV report
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-10 rounded-lg border border-white/10 px-4 py-2.5 text-sm font-bold text-[#D1D1D6] transition hover:bg-white/[0.05] print:hidden"
          >
            Print / Save as PDF
          </button>
          <button
            type="button"
            onClick={loadData}
            disabled={loading || !hasValidRange}
            className="min-h-10 rounded-lg border border-white/10 px-4 py-2.5 text-sm font-bold text-[#D1D1D6] transition hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Refresh Sales Records
          </button>
          {(rangeError || !hasValidRange) && (
            <p role="alert" className="m-0 w-full text-sm text-rose-300">
              {rangeError || "Select a valid inclusive Manila date range."}
            </p>
          )}
        </div>
      </section>

      {loading ? (
        <div aria-busy="true" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-28 rounded-2xl" />)}
        </div>
      ) : loadError ? (
        <div role="alert" className="rounded-xl bg-rose-400/10 p-3 text-sm text-rose-200">
          <p className="m-0">Sales reporting data could not be loaded: {loadError}</p>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="mt-3 min-h-10 rounded-lg border border-rose-200/30 px-3 py-2 font-bold text-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Retry loading report
          </button>
        </div>
      ) : !hasValidRange ? null : (
        <>
          <p className="m-0 text-xs text-[#85858F]">
            Completed sales come only from saved sales records. Unverified payment information, discounts with unverified accounting semantics, and unconfirmed delivery fees remain unavailable rather than being estimated.
          </p>
          {data.paymentError && (
            <p role="alert" className="m-0 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-200">
              Verified payment status could not be loaded: {data.paymentError}
            </p>
          )}
          {data.expenseError && (
            <p role="alert" className="m-0 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-200">
              Expenses and net income are unavailable: {data.expenseError}
            </p>
          )}
          <section aria-label="Sales summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <MetricCard label="Total Sales Transactions" value={report.transactionCount} detail={`Paid ${report.statuses.paid} · Unpaid ${report.statuses.unpaid} · Pending verification ${report.statuses.pendingVerification}${report.statuses.unavailable ? ` · Unavailable ${report.statuses.unavailable}` : ""}`} />
            <MetricCard label="Gross Item Sales" value={metricText(report.metrics.grossItemSales)} detail="Calculated from saved item snapshots" />
            <MetricCard label="Discounts" value={metricText(report.metrics.discounts)} detail={report.metrics.discounts.available ? "Verified recorded discounts" : "Unavailable until discount semantics are verified"} />
            <MetricCard label="Delivery Fees" value={metricText(report.metrics.confirmedDeliveryFees)} detail="Confirmed fees only; reported separately from item sales" />
            <MetricCard label="Total Expenses" value={metricText(report.metrics.totalExpenses)} detail={`${report.expenses.length} authorized expense records in range`} />
            <MetricCard label="Net Income" value={metricText(report.metrics.estimatedNetIncome)} detail="Unavailable unless sales, discounts, and expenses are verified" />
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
            <h3 className="m-0 text-base font-extrabold">Best-selling products</h3>
            <p className="mb-0 mt-1 text-xs text-[#85858F]">Completed-order item snapshots ranked by quantity.</p>
            {report.metrics.bestSellingProducts.available
              ? report.metrics.bestSellingProducts.products.length ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left text-sm">
                    <thead className="text-xs text-[#85858F]">
                      <tr><th className="py-2 pr-3 font-bold">Product</th><th className="py-2 pr-3 text-right font-bold">Quantity sold</th><th className="py-2 text-right font-bold">Item sales</th></tr>
                    </thead>
                    <tbody>
                      {report.metrics.bestSellingProducts.products.map((item) => (
                        <tr key={item.key} className="border-t border-white/[0.06]">
                          <td className="py-3 pr-3">{item.name}</td>
                          <td className="py-3 pr-3 text-right">{item.quantity}</td>
                          <td className="py-3 text-right font-bold">{formatMoney(item.sales)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">No item sales in this date range.</p>
              : <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">Unavailable: {report.metrics.bestSellingProducts.issues.join(" ")}</p>}
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
            <h3 className="m-0 text-base font-extrabold">Sales records</h3>
            {report.records.length ? (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[1500px] text-left text-sm">
                  <thead className="text-xs text-[#85858F]">
                    <tr>
                      <th className="py-2 pr-3 font-bold">Sales Record ID</th>
                      <th className="py-2 pr-3 font-bold">Order Number</th>
                      <th className="py-2 pr-3 font-bold">Completion Date</th>
                      <th className="py-2 pr-3 font-bold">Order Type</th>
                      <th className="py-2 pr-3 font-bold">Products Purchased</th>
                      <th className="py-2 pr-3 text-right font-bold">Quantity</th>
                      <th className="py-2 pr-3 text-right font-bold">Subtotal</th>
                      <th className="py-2 pr-3 text-right font-bold">Discount</th>
                      <th className="py-2 pr-3 text-right font-bold">Delivery Fee</th>
                      <th className="py-2 pr-3 text-right font-bold">Total Amount</th>
                      <th className="py-2 pr-3 font-bold">Payment Method</th>
                      <th className="py-2 font-bold">Payment Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.records.map((record) => {
                      const completedAt = record.completed_at ? new Date(record.completed_at) : null;
                      const validCompletedAt = completedAt && !Number.isNaN(completedAt.getTime());
                      const snapshot = Array.isArray(record.items_snapshot) ? record.items_snapshot : [];
                      const itemSales = getGrossItemSales({
                        items: data.orders.find((order) => order.order_id === record.order_id)?.items,
                      });
                      return (
                        <tr key={record.sales_record_id} className="border-t border-white/[0.06] align-top">
                          <td className="max-w-[180px] break-all py-3 pr-3 text-xs text-[#A1A1AA]">{record.sales_record_id}</td>
                          <td className="whitespace-nowrap py-3 pr-3 font-bold">#{record.order_no}</td>
                          <td className="whitespace-nowrap py-3 pr-3 text-[#A1A1AA]">{validCompletedAt ? businessDateTimeFormatter.format(completedAt) : "Unavailable"}</td>
                          <td className="py-3 pr-3">{record.order_type || "Unavailable"}</td>
                          <td className="min-w-[220px] py-3 pr-3">
                            {itemsDescription(snapshot)}
                            <details className="mt-1 text-xs text-[#A1A1AA]">
                              <summary className="cursor-pointer font-bold text-[#FF727D]">View Sales Details</summary>
                              <ul className="mb-0 mt-2 list-disc pl-4">
                                {snapshot.map((item, index) => (
                                  <li key={`${record.sales_record_id}-${index}`}>
                                    {item.name || "Menu item"} {item.variant ? `(${item.variant})` : ""} × {item.quantity ?? "Unavailable"}
                                    {item.notes ? ` — ${item.notes}` : ""}
                                  </li>
                                ))}
                              </ul>
                              <p className="mb-0 mt-2">Item snapshot sales: {metricText(itemSales)}</p>
                            </details>
                          </td>
                          <td className="whitespace-nowrap py-3 pr-3 text-right">{itemQuantity(snapshot)}</td>
                          <td className="whitespace-nowrap py-3 pr-3 text-right">{record.subtotal === null || record.subtotal === undefined ? "Unavailable" : formatMoney(record.subtotal)}</td>
                          <td className="whitespace-nowrap py-3 pr-3 text-right">{record.discount_amount === null || record.discount_amount === undefined ? "Unavailable" : formatMoney(record.discount_amount)}</td>
                          <td className="whitespace-nowrap py-3 pr-3 text-right">{record.delivery_fee === null || record.delivery_fee === undefined ? "Unavailable" : formatMoney(record.delivery_fee)}</td>
                          <td className="whitespace-nowrap py-3 pr-3 text-right font-bold">{record.total_amount === null || record.total_amount === undefined ? "Unavailable" : formatMoney(record.total_amount)}</td>
                          <td className="py-3 pr-3">{record.payment_method || "Unavailable"}</td>
                          <td className="py-3">{record.payment_status || "Unavailable"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">
                {search ? "No sales records match this order number." : "No completed sales records found for the selected date range."}
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
            <h3 className="m-0 text-base font-extrabold">Expenses in range</h3>
            {data.expenseError ? <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">Unavailable: {data.expenseError}</p>
              : report.expenses.length ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[700px] text-left text-sm">
                    <thead className="text-xs text-[#85858F]">
                      <tr><th className="py-2 pr-3 font-bold">Date</th><th className="py-2 pr-3 font-bold">Category</th><th className="py-2 pr-3 font-bold">Description</th><th className="py-2 pr-3 font-bold">Employee</th><th className="py-2 text-right font-bold">Amount</th></tr>
                    </thead>
                    <tbody>
                      {report.expenses.map((expense) => (
                        <tr key={expense.id} className="border-t border-white/[0.06]">
                          <td className="py-3 pr-3">{expense.expense_date}</td>
                          <td className="py-3 pr-3">{expense.category}</td>
                          <td className="py-3 pr-3">{expense.description}</td>
                          <td className="py-3 pr-3">{expense.employeeName}</td>
                          <td className="py-3 text-right font-bold">{formatMoney(expense.amount)}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-white/[0.06]">
                        <td colSpan="4" className="py-3 pr-3 text-right font-extrabold">Total expenses</td>
                        <td className="py-3 text-right font-extrabold">{metricText(report.metrics.totalExpenses)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">No expenses recorded for the selected date range.</p>}
          </section>
        </>
      )}
    </section>
  );
}
