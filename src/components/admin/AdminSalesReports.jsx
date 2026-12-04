import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatOrderId } from "../../data/orderStorage";
import {
  calculateFinancialMetrics,
  getBusinessDateKey,
  getGrossItemSales,
  getOrderStatus,
  getRecognitionDate,
} from "../../data/financialCalculations";
import { loadReportingData } from "../../data/reportingDataService";
import { formatMoney } from "../../data/menuData";
import { Skeleton } from "../common/Skeleton";

const businessDateTimeFormatter = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  dateStyle: "medium",
  timeStyle: "short",
});

function metricText(metric) {
  return metric?.available === true ? formatMoney(metric.value) : "Unavailable";
}

function metricCsvValue(metric) {
  return metric?.available === true ? metric.value : "Unavailable";
}

function validBusinessDate(value) {
  return typeof value === "string" && getBusinessDateKey(value) === value;
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function getReportCompletionDate(order) {
  const date = getRecognitionDate(order);
  return date ? getBusinessDateKey(date) || "Unavailable" : "Unavailable";
}

function downloadReportCsv(report, startDate, endDate) {
  const paymentRows = report.paymentBreakdown.available
    ? report.paymentBreakdown.methods.map(({ method, count, amount }) => [method, count, amount])
    : [["Unavailable", "Unavailable", "Unavailable"]];
  const sellerRows = report.bestSellers.available
    ? report.bestSellers.products.map(({ name, quantity, sales }) => [name, quantity, sales])
    : [["Unavailable", "Unavailable", "Unavailable"]];
  const rows = [
    ["Sales report", `From ${startDate}`, `To ${endDate}`],
    [],
    ["Summary", "Value"],
    ["Recognized sales", metricCsvValue(report.metrics.recognizedSales)],
    ["Gross item sales", metricCsvValue(report.metrics.grossItemSales)],
    ["Confirmed delivery fees", metricCsvValue(report.metrics.confirmedDeliveryFees)],
    ["Completed orders", report.completedOrders ?? "Unavailable"],
    ["Cancelled orders", "Unavailable"],
    ["Expenses total", metricCsvValue(report.metrics.totalExpenses)],
    ["Estimated net income", metricCsvValue(report.metrics.estimatedNetIncome)],
    [],
    ["Expense details", "Date", "Category", "Description", "Employee", "Amount"],
    ...report.expenses.map((expense) => [
      "",
      expense.expense_date,
      expense.category,
      expense.description,
      expense.employeeName,
      expense.amount,
    ]),
    [],
    ["Payment method", "Payments", "Amount"],
    ...paymentRows,
    [],
    ["Best sellers", "Quantity sold", "Sales"],
    ...sellerRows,
    [],
    ["Completed order details", "Completion date", "Order ID", "Status", "Gross item sales"],
    ...report.sortedOrders.map((order) => {
      return [
        "",
        getReportCompletionDate(order),
        formatOrderId(order.id ?? order.orderId ?? order.order_id),
        getOrderStatus(order),
        metricCsvValue(getGrossItemSales(order)),
      ];
    }),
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
  const [data, setData] = useState({ orders: [], expenses: [], payments: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [rangeError, setRangeError] = useState("");
  const [today] = useState(() => getBusinessDateKey(new Date()));
  const [startDate, setStartDate] = useState(() => {
    const date = getBusinessDateKey(new Date());
    return `${date.slice(0, 7)}-01`;
  });
  const [endDate, setEndDate] = useState(() => getBusinessDateKey(new Date()));
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);

  const loadData = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setLoadError("");
    setData({ orders: [], expenses: [], payments: [] });
    try {
      const loaded = await loadReportingData();
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      setData(loaded);
      setLoadError("");
    } catch (error) {
      if (!mountedRef.current || requestId !== requestIdRef.current) return;
      setData({ orders: [], expenses: [], payments: [] });
      setLoadError(error instanceof Error ? error.message : "Reporting data could not be loaded.");
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const timer = window.setTimeout(loadData, 0);
    return () => {
      window.clearTimeout(timer);
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, [loadData]);

  const hasValidRange = validBusinessDate(startDate)
    && validBusinessDate(endDate)
    && startDate <= endDate;

  const report = useMemo(() => {
    const metrics = calculateFinancialMetrics({
      orders: data.orders,
      payments: data.payments,
      expenses: data.expenses,
      startDate,
      endDate,
    });
    const orderDataAvailable = metrics.grossItemSales.available && metrics.bestSellingProducts.available;
    const sortedOrders = orderDataAvailable
      ? [...metrics.completedOrders].sort((left, right) => (
        (getRecognitionDate(right)?.getTime() || 0) - (getRecognitionDate(left)?.getTime() || 0)
      ))
      : [];
    const expenses = data.expenses
      .filter((expense) => expense.expense_date >= startDate && expense.expense_date <= endDate)
      .sort((left, right) => right.expense_date.localeCompare(left.expense_date));
    return {
      metrics,
      orderDataAvailable,
      sortedOrders,
      expenses,
      completedOrders: orderDataAvailable ? sortedOrders.length : null,
      bestSellers: metrics.bestSellingProducts,
      paymentBreakdown: metrics.paymentMethodBreakdown,
    };
  }, [data, startDate, endDate]);

  const updateDate = (setter) => (event) => {
    const value = event.target.value;
    setter(value);
    const nextStart = setter === setStartDate ? value : startDate;
    const nextEnd = setter === setEndDate ? value : endDate;
    setRangeError(
      validBusinessDate(nextStart) && validBusinessDate(nextEnd) && nextStart > nextEnd
        ? "The start date must be on or before the end date."
        : "",
    );
  };

  return (
    <section className="admin-page-shell admin-page-stack">
      <section aria-label="Report date range" className="flex flex-wrap items-end gap-3 rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
        <label className="min-w-[180px] flex-1 text-xs font-bold text-[#A1A1AA]">
          Start date
          <input type="date" value={startDate} max={today} onChange={updateDate(setStartDate)} className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60" required />
        </label>
        <label className="min-w-[180px] flex-1 text-xs font-bold text-[#A1A1AA]">
          End date
          <input type="date" value={endDate} max={today} onChange={updateDate(setEndDate)} className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60" required />
        </label>
        <button type="button" disabled={!hasValidRange || loading || Boolean(loadError)} onClick={() => downloadReportCsv(report, startDate, endDate)} className="min-h-10 rounded-lg bg-[#E63946] px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-[#C92D3A] disabled:cursor-not-allowed disabled:opacity-50">Download CSV report</button>
        <button type="button" onClick={() => window.print()} className="min-h-10 rounded-lg border border-white/10 px-4 py-2.5 text-sm font-bold text-[#D1D1D6] transition hover:bg-white/[0.05] print:hidden">Print / Save as PDF</button>
        {(rangeError || !hasValidRange) && <p role="alert" className="m-0 w-full text-sm text-rose-300">{rangeError || "Select a valid inclusive Manila date range."}</p>}
      </section>

      {loading ? (
        <div aria-busy="true" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-28 rounded-2xl" />)}
          <button type="button" disabled className="min-h-10 rounded-lg border border-white/10 px-3 py-2 text-sm font-bold text-[#A1A1AA] disabled:cursor-not-allowed disabled:opacity-50">Retry loading report</button>
        </div>
      ) : loadError ? (
        <div role="alert" className="rounded-xl bg-rose-400/10 p-3 text-sm text-rose-200">
          <p className="m-0">Reporting data could not be loaded: {loadError}</p>
          <button type="button" onClick={loadData} disabled={loading} className="mt-3 min-h-10 rounded-lg border border-rose-200/30 px-3 py-2 font-bold text-rose-100 disabled:cursor-not-allowed disabled:opacity-50">
            Retry loading report
          </button>
        </div>
      ) : !hasValidRange ? null : (
        <>
          <p className="m-0 text-xs text-[#85858F]">Financial totals use canonical Supabase orders and expenses. Unresolved accounting metrics are shown as unavailable.</p>
          <section aria-label="Sales summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <MetricCard label="Recognized sales" value={metricText(report.metrics.recognizedSales)} detail="Unavailable until discount semantics are verified" />
            <MetricCard label="Gross item sales" value={metricText(report.metrics.grossItemSales)} detail="Completed-order snapshots only" />
            <MetricCard label="Confirmed delivery fees" value={metricText(report.metrics.confirmedDeliveryFees)} detail="Reported separately from item sales" />
            <MetricCard label="Recorded expenses" value={metricText(report.metrics.totalExpenses)} detail={`${report.expenses.length} canonical expense records in range`} />
            <MetricCard label="Estimated net income" value={metricText(report.metrics.estimatedNetIncome)} detail="Unavailable pending accounting approval" />
            <MetricCard label="Completed orders" value={report.completedOrders ?? "Unavailable"} detail="Completion-date filtered" />
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            <section className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
              <h3 className="m-0 text-base font-extrabold">Payment method totals</h3>
              <p className="mb-0 mt-1 text-xs text-[#85858F]">Unavailable until payment reporting-date semantics and complete attempts are approved.</p>
              {report.paymentBreakdown.available ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[360px] text-left text-sm"><tbody>{report.paymentBreakdown.methods.map((payment) => <tr key={payment.method} className="border-t border-white/[0.06]"><td className="py-3 pr-3">{payment.method}</td><td className="py-3 pr-3 text-right">{payment.count}</td><td className="py-3 text-right font-bold">{formatMoney(payment.amount)}</td></tr>)}</tbody></table></div> : <p className="mb-0 mt-5 text-sm text-[#A1A1AA]">Unavailable</p>}
            </section>
            <section className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
              <h3 className="m-0 text-base font-extrabold">Best sellers</h3>
              <p className="mb-0 mt-1 text-xs text-[#85858F]">Completed-order item snapshots ranked by quantity.</p>
              {report.bestSellers.available ? report.bestSellers.products.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[360px] text-left text-sm"><tbody>{report.bestSellers.products.map((item) => <tr key={item.key} className="border-t border-white/[0.06]"><td className="py-3 pr-3">{item.name}</td><td className="py-3 pr-3 text-right">{item.quantity}</td><td className="py-3 text-right font-bold">{formatMoney(item.sales)}</td></tr>)}</tbody></table></div> : <p className="mb-0 mt-5 text-sm text-[#A1A1AA]">No item sales in this date range.</p> : <p className="mb-0 mt-5 text-sm text-[#A1A1AA]">Unavailable</p>}
            </section>
          </div>

          <section className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
            <h3 className="m-0 text-base font-extrabold">Expenses in range</h3>
            {!report.metrics.totalExpenses.available ? <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">Unavailable: {report.metrics.totalExpenses.issues.join(" ")}</p> : report.expenses.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="text-xs text-[#85858F]"><tr><th className="py-2 pr-3 font-bold">Date</th><th className="py-2 pr-3 font-bold">Category</th><th className="py-2 pr-3 font-bold">Description</th><th className="py-2 pr-3 font-bold">Employee</th><th className="py-2 text-right font-bold">Amount</th></tr></thead><tbody>{report.expenses.map((expense) => <tr key={expense.id} className="border-t border-white/[0.06]"><td className="py-3 pr-3">{expense.expense_date}</td><td className="py-3 pr-3">{expense.category}</td><td className="py-3 pr-3">{expense.description}</td><td className="py-3 pr-3">{expense.employeeName}</td><td className="py-3 text-right font-bold">{formatMoney(expense.amount)}</td></tr>)}<tr className="border-t border-white/[0.06]"><td colSpan="4" className="py-3 pr-3 text-right font-extrabold">Total expenses</td><td className="py-3 text-right font-extrabold">{metricText(report.metrics.totalExpenses)}</td></tr></tbody></table></div> : <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">No expenses recorded for the selected date range.</p>}
          </section>

          <section className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5">
            <h3 className="m-0 text-base font-extrabold">Completed orders in range</h3>
              {!report.orderDataAvailable ? <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">Unavailable: order snapshot data is incomplete or invalid.</p> : report.sortedOrders.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="text-xs text-[#85858F]"><tr><th className="py-2 pr-3 font-bold">Completion date</th><th className="py-2 pr-3 font-bold">Order</th><th className="py-2 pr-3 font-bold">Status</th><th className="py-2 text-right font-bold">Gross item sales</th></tr></thead><tbody>{report.sortedOrders.map((order) => { const date = getRecognitionDate(order); const gross = getGrossItemSales(order); const validDate = date && !Number.isNaN(date.getTime()) ? date : null; return <tr key={order.orderId ?? order.order_id ?? order.id} className="border-t border-white/[0.06]"><td className="py-3 pr-3 text-[#A1A1AA]">{validDate ? businessDateTimeFormatter.format(validDate) : "Unavailable"}</td><td className="py-3 pr-3 font-bold">#{formatOrderId(order.id ?? order.orderId ?? order.order_id)}</td><td className="py-3 pr-3">{getOrderStatus(order)}</td><td className="py-3 text-right font-bold">{metricText(gross)}</td></tr>; })}</tbody></table></div> : <p className="mb-0 mt-4 text-sm text-[#A1A1AA]">No completed orders found for the selected date range.</p>}
          </section>
        </>
      )}
    </section>
  );
}
