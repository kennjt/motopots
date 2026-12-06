import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { formatMoney, loadMenuCatalog, menuItems } from "./data/menuData";
import {
  ORDERS_STORAGE_KEY,
  ORDERS_UPDATED_EVENT,
  formatOrderId,
  readOrders,
  recordOrderStatus,
  saveOrders,
} from "./data/orderStorage";
import { ImageWithSkeleton, Skeleton } from "./components/common/Skeleton";
import { showConfirm, showError, showSuccess, showWarning } from "./utils/swal";
import AdminMenuCatalog from "./components/admin/AdminMenuCatalog";
import { isCashPaymentSaving } from "./data/paymentUi";
import { useEmployeeAuth } from "./auth/employeeAuthContext";
import {
  beginPaymentHistoryLoad,
  completePaymentHistoryLoad,
  createPaymentHistoryState,
  failPaymentHistoryLoad,
  invalidatePaymentHistory,
  togglePaymentHistoryExpanded,
} from "./data/paymentHistoryState";
import {
  getEmployeePaymentProofUrl,
  getNextDeliveryStatus,
  loadEmployeePaymentHistory,
  loadEmployeeOrders,
  loadEmployeePaymentReviews,
  markEmployeeCashPaymentPaid,
  resolveEmployeeCancellation,
  resolveEmployeeGcashPayment,
  getNextEmployeeOrderStatuses,
  setEmployeeOrderStatus,
  setEmployeeDeliveryStatus,
  setOrderDeliveryFee,
} from "./data/employeeOrderService";
import {
  getStaffOrderStatusLabel,
  getStaffOrderStatusValue,
} from "./components/orders/staffOrderStatus";

const orderStatuses = [
  "Pending",
  "Pending Confirmation",
  "Preparing",
  "Ready for Pickup",
  "Completed",
  "Cancelled",
];

const deliveryStatuses = [
  "Pending",
  "Preparing",
  "Ready for Delivery",
  "Out for Delivery",
  "Delivered",
];

function Icon({ name, className = "h-5 w-5" }) {
  const paths = {
    overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
      </>
    ),
    orders: (
      <>
        <path d="M7 3h10l3 3v15H4V3h3Z" />
        <path d="M8 11h8M8 15h8M8 7h3" />
      </>
    ),
    menu: (
      <>
        <path d="M4 4v6a3 3 0 0 0 6 0V4M7 4v17M16 4v17M16 4c3 2 4 5 4 8h-4" />
      </>
    ),
    chart: (
      <>
        <path d="M4 19V5M4 19h17" />
        <path d="m7 15 4-4 3 2 6-7" />
      </>
    ),
    search: (
      <>
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </>
    ),
    bell: (
      <>
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
      </>
    ),
    arrow: (
      <>
        <path d="M7 17 17 7M7 7h10v10" />
      </>
    ),
    chevron: <path d="m7 10 5 5 5-5" />,
    clock: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
    cash: (
      <>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <circle cx="12" cy="12" r="3" />
        <path d="M7 9h.01M17 15h.01" />
      </>
    ),
    package: (
      <>
        <path d="m12 3 9 5-9 5-9-5 9-5Z" />
        <path d="M3 8v9l9 5 9-5V8M12 13v9" />
      </>
    ),
    people: (
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="10" cy="7" r="4" />
        <path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
    logout: (
      <>
        <path d="M10 17l5-5-5-5M15 12H3" />
        <path d="M12 3h6a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3h-6" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.86 1.86-.06-.06A1.7 1.7 0 0 0 16 18.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V20h-3v-.1A1.7 1.7 0 0 0 10.6 18.4a1.7 1.7 0 0 0-1.88.34l-.06.06-1.86-1.86.06-.06A1.7 1.7 0 0 0 7.2 15a1.7 1.7 0 0 0-1.6-1H5.5v-3h.1A1.7 1.7 0 0 0 7.2 9.4a1.7 1.7 0 0 0-.34-1.88l-.06-.06L8.66 5.6l.06.06A1.7 1.7 0 0 0 10.6 5.4a1.7 1.7 0 0 0 1-.6A1.7 1.7 0 0 0 12 3.7V3.6h3v.1A1.7 1.7 0 0 0 16 5.4a1.7 1.7 0 0 0 1.88-.34l.06-.06 1.86 1.86-.06.06A1.7 1.7 0 0 0 19.4 8.8a1.7 1.7 0 0 0 1.6 1h.1v3H21A1.7 1.7 0 0 0 19.4 15Z" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function getOrderDate(order) {
  const date = new Date(order.createdAt || order.date || order.id);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getOrderStatus(order) {
  return order.orderStatus || order.status || "Pending";
}

function getDeliveryStatus(order) {
  return order.deliveryStatus || "Pending";
}

function getCustomerName(order) {
  if (typeof order.customer === "string") return order.customer;
  return order.customer?.name || "Guest customer";
}

function getDeliveryAddress(order) {
  const address = order.deliveryAddress;
  if (!address) return "";
  return address.formatted || [
    address.houseNumber,
    address.street,
    address.subdivision,
    address.barangay,
    address.city,
    address.province,
    address.region,
    address.postalCode,
  ].filter(Boolean).join(", ");
}

function getOrderItems(order) {
  return Array.isArray(order.items) ? order.items : [];
}

function getOrderStatusHistory(order) {
  const history = Array.isArray(order.statusHistory)
    ? order.statusHistory.filter(
        (entry) => entry && typeof entry.status === "string",
      )
    : [];
  return history.length
    ? history
    : [
        {
          status: getOrderStatus(order),
          timestamp: null,
        },
      ];
}

function formatStatusTimestamp(timestamp) {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("en-PH", {
        timeZone: "Asia/Manila",
        dateStyle: "medium",
        timeStyle: "short",
      });
}

function getProductPriceLabel(item) {
  const product = menuItems.find(
    (menuItem) => menuItem.id === item.productId || menuItem.name === item.name,
  );
  const prices =
    product?.variants?.map((variant) => variant.price) ||
    [item.minPrice, item.maxPrice].filter((price) => price !== undefined);
  if (!prices.length) return "Price unavailable";

  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  return minPrice === maxPrice
    ? formatMoney(minPrice)
    : `${formatMoney(minPrice)}–${formatMoney(maxPrice)}`;
}

function mergeOrderSources(serverOrders, localOrders) {
  const localByServerId = new Map(
    localOrders
      .filter((order) => order.orderId)
      .map((order) => [String(order.orderId), order]),
  );
  const mergedServerIds = new Set(serverOrders.map((order) => String(order.orderId)));
  return [
    ...serverOrders.map((order) => {
      const local = localByServerId.get(String(order.orderId));
      return {
        ...local,
        ...order,
        items: order.items?.length ? order.items : local?.items || [],
        deliveryAddress: order.deliveryAddress || local?.deliveryAddress,
        source: "supabase",
      };
    }),
    ...localOrders.filter(
      (order) => !order.orderId || !mergedServerIds.has(String(order.orderId)),
    ),
  ];
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getCashPaymentId(order) {
  const paymentId = typeof order?.paymentId === "string" ? order.paymentId.trim() : "";
  return uuidPattern.test(paymentId) ? paymentId : null;
}

function canMarkCashPaymentPaid(order) {
  return Boolean(
    typeof order?.orderId === "string"
      && uuidPattern.test(order.orderId.trim())
      && String(order.paymentMethod || "").trim().toLowerCase() === "cash"
      && String(order.paymentStatus || "").trim().toLowerCase() === "unpaid",
  );
}

function getEligibleCashPaymentId(payments) {
  if (!Array.isArray(payments)) return null;
  const eligible = payments.slice().reverse().find((payment) => (
    typeof payment?.paymentId === "string"
      && uuidPattern.test(payment.paymentId.trim())
      && String(payment.paymentMethod || "").trim().toLowerCase() === "cash"
      && String(payment.paymentStatus || "").trim().toLowerCase() === "unpaid"
  ));
  return eligible ? eligible.paymentId.trim() : null;
}

function formatOrderType(orderType) {
  switch (String(orderType || "").trim()) {
    case "Dine-in":
      return "Dine In";
    case "Pickup":
      return "Pick Up";
    case "Delivery":
      return "For Delivery";
    default:
      return "Not recorded";
  }
}

function getUpdateStatusOptions(order) {
  if (order?.orderType === "Delivery") return deliveryStatuses;
  if (order?.orderType === "Dine-in" || order?.orderType === "Pickup") {
    const currentStatus = getOrderStatus(order);
    return [currentStatus, ...getNextEmployeeOrderStatuses(currentStatus)];
  }
  return null;
}

function getUpdateStatusValue(order) {
  if (order?.orderType === "Delivery" || order?.orderType === "Dine-in" || order?.orderType === "Pickup") {
    return getStaffOrderStatusValue(order);
  }
  return "";
}

function getUpdateStatusLabel(order) {
  if (order?.orderType === "Delivery" || order?.orderType === "Dine-in" || order?.orderType === "Pickup") {
    return getStaffOrderStatusLabel(order);
  }
  return "Status unavailable";
}

function getUpdateStatusClass(order) {
  const status = getUpdateStatusValue(order);
  if (status === "Completed" || status === "Delivered") return "bg-emerald-400/10 text-emerald-300";
  if (status === "Cancelled") return "bg-red-400/10 text-red-300";
  return "bg-amber-300/10 text-amber-200";
}

function PaymentHistoryPanel({ order, payments, loading, error, expanded, onToggle, onRetry }) {
  if (!order.orderId) return null;
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => onToggle(order.orderId)}
        aria-expanded={expanded}
        className="text-[10px] font-bold text-[#FF929A] hover:text-white"
      >
        {expanded ? "Hide payment history" : "View payment history"}
      </button>
      {expanded && (
        <div className="mt-2 space-y-2 rounded-lg bg-[#141419] p-2 text-[10px]">
          {loading && (
            payments.length === 0 ? (
              <div aria-busy="true" aria-label="Loading payment history" className="space-y-2">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ) : (
              <p className="m-0 text-[#85858F]" role="status">Refreshing payment history…</p>
            )
          )}
          {!loading && error && (
            <div className="space-y-2">
              <p className="m-0 text-red-300">{error}</p>
              <button
                type="button"
                onClick={() => onRetry(order.orderId)}
                className="font-bold text-[#FF929A] hover:text-white"
              >
                Retry
              </button>
            </div>
          )}
          {!loading && !error && payments.length === 0 && (
            <p className="m-0 text-[#85858F]">No payment attempts recorded.</p>
          )}
          {payments.map((payment) => (
            <div key={payment.paymentId} className="border-b border-white/[0.06] pb-2 last:border-0 last:pb-0">
              <div className="flex flex-wrap justify-between gap-2 font-bold text-[#D1D1D6]">
                <span>{payment.paymentMethod || "Payment"} · {payment.paymentStatus || "Unknown"}</span>
                <span>{formatMoney(Number(payment.amount) || 0)}</span>
              </div>
              <p className="m-0 mt-1 text-[#85858F]">
                {payment.createdAt ? new Date(payment.createdAt).toLocaleString() : "Date unavailable"}
                {payment.paymentReference ? ` · Ref: ${payment.paymentReference}` : ""}
              </p>
              {payment.paidAt && <p className="m-0 text-[#85858F]">Paid: {new Date(payment.paidAt).toLocaleString()}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function OrderTableSkeleton({ mobile = false }) {
  if (mobile) {
    return (
      <div aria-busy="true" aria-label="Loading orders" className="space-y-3 p-4">
        {Array.from({ length: 3 }, (_, index) => (
          <article key={index} className="rounded-xl border border-white/[0.07] bg-[#1B1B22] p-4">
            <div className="flex items-center justify-between gap-3">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-20 rounded-full" />
            </div>
            <Skeleton className="mt-3 h-3 w-2/3" />
            <Skeleton className="mt-2 h-3 w-1/2" />
            <Skeleton className="mt-4 h-8 w-full rounded-lg" />
          </article>
        ))}
      </div>
    );
  }

  return (
    <div aria-busy="true" aria-label="Loading orders" className="overflow-x-auto">
      <table className="w-full border-collapse">
        <tbody>
          {Array.from({ length: 4 }, (_, rowIndex) => (
            <tr key={rowIndex} className="border-t border-white/[0.05]">
              {Array.from({ length: 9 }, (_, cellIndex) => (
                <td key={cellIndex} className="px-4 py-4">
                  <Skeleton className={`h-3 ${cellIndex === 0 ? "w-20" : cellIndex === 8 ? "ml-auto w-16" : "w-full max-w-24"}`} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaymentReviewSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading payment reviews" className="mt-4 space-y-3">
      {Array.from({ length: 2 }, (_, index) => (
        <article key={index} className="rounded-xl border border-white/[0.07] bg-[#1B1B22] p-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-3 w-48 max-w-full" />
              <Skeleton className="h-3 w-40 max-w-full" />
              <Skeleton className="h-3 w-36 max-w-full" />
            </div>
            <div className="flex gap-2">
              <Skeleton className="h-8 w-20 rounded-lg" />
              <Skeleton className="h-8 w-16 rounded-lg" />
              <Skeleton className="h-8 w-16 rounded-lg" />
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

function AdminDashboard({ embedded = false, page = "overview", showPageHeading = true }) {
  const navigate = useNavigate();
  const { signOut } = useEmployeeAuth();
  const [localOrders, setLocalOrders] = useState(readOrders);
  const [serverOrders, setServerOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [serverOrderError, setServerOrderError] = useState("");
  const [paymentReviews, setPaymentReviews] = useState([]);
  const [paymentReviewsLoading, setPaymentReviewsLoading] = useState(true);
  const [paymentReviewError, setPaymentReviewError] = useState("");
  const [paymentProofUrls, setPaymentProofUrls] = useState({});
  const [paymentHistoryState, setPaymentHistoryState] = useState(createPaymentHistoryState);
  const [loadingPaymentProof, setLoadingPaymentProof] = useState(null);
  const [savingPaymentDecision, setSavingPaymentDecision] = useState(null);
  const [savingCashPayment, setSavingCashPayment] = useState(null);
  const [today] = useState(() => new Date());
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All statuses");
  const [statusChange, setStatusChange] = useState(null);
  const [statusRemarks, setStatusRemarks] = useState("");
  const [statusChangeError, setStatusChangeError] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);
  const [deliveryFeeDrafts, setDeliveryFeeDrafts] = useState({});
  const [savingDeliveryFee, setSavingDeliveryFee] = useState(null);
  const [savingDeliveryStatus, setSavingDeliveryStatus] = useState(null);
  const [activeSection, setActiveSection] = useState("overview");
  const mainRef = useRef(null);
  const paymentHistoryRequestCounter = useRef(0);

  const orders = useMemo(
    () => mergeOrderSources(serverOrders, localOrders),
    [localOrders, serverOrders],
  );

  useEffect(() => {
    const sectionIds = [
      "overview",
      "orders",
      "menu",
      "inventory",
      "performance",
    ];
    const updateActiveSection = () => {
      const container = mainRef.current;
      if (!container) return;
      const viewportTop = container.getBoundingClientRect().top;

      let current = "overview";
      let smallestDistance = Number.POSITIVE_INFINITY;
      sectionIds.forEach((id) => {
        const section = document.getElementById(id);
        if (!section) return;
        const distance = Math.abs(
          section.getBoundingClientRect().top - viewportTop - 80,
        );
        if (distance < smallestDistance) {
          smallestDistance = distance;
          current = id;
        }
      });
      setActiveSection(current);
    };

    const container = mainRef.current;
    container?.addEventListener("scroll", updateActiveSection, {
      passive: true,
    });
    window.addEventListener("resize", updateActiveSection);
    updateActiveSection();
    return () => {
      container?.removeEventListener("scroll", updateActiveSection);
      window.removeEventListener("resize", updateActiveSection);
    };
  }, []);

  const scrollToSection = (event, sectionId) => {
    event.preventDefault();
    if (embedded) {
      const routes = {
        overview: "/staff",
        orders: "/staff/orders",
        menu: "/staff/menu",
        inventory: "/staff/inventory",
        performance: "/staff/performance",
      };
      navigate(routes[sectionId] || "/staff");
      return;
    }
    const section = document.getElementById(sectionId);
    if (!section) return;
    setActiveSection(sectionId);

    const container = mainRef.current;
    if (!container) return;
    if (sectionId === "overview") {
      container.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      const top = section.offsetTop - 24;
      container.scrollTo({ top: Math.max(top, 0), behavior: "smooth" });
    }
  };

  useEffect(() => {
    const syncOrders = (event) => {
      if (!event.key || event.key === ORDERS_STORAGE_KEY)
        setLocalOrders(readOrders());
    };
    loadMenuCatalog();
    let mounted = true;
    Promise.all([loadEmployeeOrders(), loadEmployeePaymentReviews()])
      .then(([loadedOrders, loadedReviews]) => {
        if (!mounted) return;
        setServerOrders(loadedOrders);
        setPaymentReviews(loadedReviews);
        setServerOrderError("");
        setPaymentReviewError("");
      })
      .catch((error) => {
        if (!mounted) return;
        setServerOrderError(error.message || "Orders could not be loaded.");
        setPaymentReviewError(error.message || "Payment reviews could not be loaded.");
      })
      .finally(() => {
        if (!mounted) return;
        setOrdersLoading(false);
        setPaymentReviewsLoading(false);
      });
    window.addEventListener("storage", syncOrders);
    window.addEventListener(ORDERS_UPDATED_EVENT, syncOrders);
    return () => {
      mounted = false;
      window.removeEventListener("storage", syncOrders);
      window.removeEventListener(ORDERS_UPDATED_EVENT, syncOrders);
    };
  }, []);

  const todayKey = today.toDateString();
  const todaysOrders = orders.filter(
    (order) => getOrderDate(order)?.toDateString() === todayKey,
  );
  const pendingCount = orders.filter(
    (order) => getOrderStatus(order) === "Pending",
  ).length;
  const todaysValue = todaysOrders.reduce(
    (total, order) => total + Number(order.total || 0),
    0,
  );

  const salesByDay = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(today);
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - (6 - index));
      const dateKey = date.toDateString();
      const amount = orders.reduce(
        (total, order) =>
          getOrderDate(order)?.toDateString() === dateKey
            ? total + Number(order.total || 0)
            : total,
        0,
      );
      return {
        label: date.toLocaleDateString("en", { weekday: "short" }),
        amount,
        isToday: index === 6,
      };
    });
    return days;
  }, [orders, today]);

  const topItems = useMemo(() => {
    const quantities = new Map();
    orders.forEach((order) => {
      getOrderItems(order).forEach((item) => {
        const key = item.productId || item.name;
        const price = Number(item.finalUnitPrice ?? item.price ?? 0);
        const current = quantities.get(key) || {
          quantity: 0,
          name: item.name,
          image: item.image,
          productId: item.productId,
          minPrice: price,
          maxPrice: price,
        };
        current.quantity += Number(item.quantity || 0);
        current.minPrice = Math.min(current.minPrice, price);
        current.maxPrice = Math.max(current.maxPrice, price);
        quantities.set(key, current);
      });
    });
    return [...quantities.values()]
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 4);
  }, [orders]);

  const filteredOrders = orders
    .filter((order) => {
      if (page === "orders" && ["Completed", "Cancelled"].includes(getOrderStatus(order))) return false;
      const query = search.trim().toLowerCase();
      const matchesSearch =
        !query ||
        String(order.id).toLowerCase().includes(query) ||
        getCustomerName(order).toLowerCase().includes(query);
      const matchesStatus =
        statusFilter === "All statuses" ||
        getOrderStatus(order) === statusFilter;
      return matchesSearch && matchesStatus;
    })
    .sort(
      (a, b) =>
        (getOrderDate(b)?.getTime() || 0) - (getOrderDate(a)?.getTime() || 0),
    )
    .slice(0, page === "overview" ? 6 : undefined);

  const beginStatusChange = (orderId, status) => {
    const order = orders.find((item) => String(item.id) === String(orderId));
    if (!order || status === getOrderStatus(order)) return;
    setStatusChange({ orderId, status });
    setStatusRemarks("");
    setStatusChangeError("");
  };

  const resolveCancellationRequest = (orderId, approved) => {
    setStatusChange({ orderId, cancellationDecision: approved });
    setStatusRemarks("");
    setStatusChangeError("");
  };

  const saveStatusChange = async (event) => {
    event.preventDefault();
    if (!statusChange || savingStatus) return;

    const selectedOrder = orders.find(
      (order) => String(order.id) === String(statusChange.orderId),
    );
    if (selectedOrder?.orderId) {
      setSavingStatus(true);
      try {
        let savedOrder;
        if (statusChange.cancellationDecision !== undefined) {
          savedOrder = await resolveEmployeeCancellation(
            selectedOrder.orderId,
            statusChange.cancellationDecision ? "approve" : "reject",
            statusRemarks,
          );
        } else {
          savedOrder = await setEmployeeOrderStatus(selectedOrder.orderId, statusChange.status);
        }
        if (typeof savedOrder?.orderStatus === "string") {
          setServerOrders((current) => current.map((serverOrder) => (
            String(serverOrder.orderId) === String(selectedOrder.orderId)
              ? { ...serverOrder, orderStatus: savedOrder.orderStatus, status: savedOrder.orderStatus }
              : serverOrder
          )));
        }
        setStatusChange(null);
        try {
          const refreshedOrders = await loadEmployeeOrders();
          setServerOrders(refreshedOrders);
          showSuccess(
            statusChange.cancellationDecision === true
              ? "Cancellation approved"
              : statusChange.cancellationDecision === false
                ? "Cancellation request declined"
                : "Order status updated",
          );
        } catch (refreshError) {
          showWarning(
            "Order status saved",
            `The status was saved, but the order list could not refresh. ${refreshError.message || "Please reload the page."}`,
          );
        }
      } catch (error) {
        setStatusChangeError(
          error instanceof Error
            ? error.message
            : "The order status could not be saved.",
        );
      } finally {
        setSavingStatus(false);
      }
      return;
    }

    const currentOrders = readOrders();
    const currentOrder = currentOrders.find(
      (order) => String(order.id) === String(statusChange.orderId),
    );
    if (
      !currentOrder
      || (
        statusChange.cancellationDecision !== undefined
        && getOrderStatus(currentOrder) !== "Cancellation Requested"
      )
      || (
        statusChange.cancellationDecision === undefined
        && getOrderStatus(currentOrder) === statusChange.status
      )
    ) {
      setLocalOrders(currentOrders);
      setStatusChange(null);
      showError(
        "Status change unavailable",
        "This order has already changed. Refresh the order list and review its current status.",
      );
      return;
    }

    const changedAt = new Date().toISOString();
    const isCancellationDecision =
      statusChange.cancellationDecision !== undefined;
    const approved = statusChange.cancellationDecision;
    const status = isCancellationDecision
      ? approved
        ? "Cancelled"
        : currentOrder.cancellationPreviousStatus || "Pending"
      : statusChange.status;
    if (
      status === "Preparing" &&
      currentOrder.orderType === "Delivery" &&
      currentOrder.orderId &&
      currentOrder.deliveryFeeConfirmed !== true
    ) {
      setStatusChangeError("Set and save the delivery fee before preparing this order.");
      return;
    }
    const updatedOrders = currentOrders.map((order) => {
      if (String(order.id) !== String(statusChange.orderId)) return order;
      const updated = {
        ...recordOrderStatus(order, status, {
          timestamp: changedAt,
          remarks: statusRemarks,
        }),
        completedAt: status === "Completed" ? changedAt : null,
        cancelledAt: status === "Cancelled" ? changedAt : null,
      };
      return isCancellationDecision
        ? {
            ...updated,
            cancellationRequestStatus: approved ? "Approved" : "Rejected",
            cancellationDecisionAt: changedAt,
          }
        : updated;
    });
    try {
      saveOrders(updatedOrders);
    } catch (error) {
      setStatusChangeError(
        error instanceof Error
          ? error.message
          : "The order status could not be saved.",
      );
      return;
    }
    setLocalOrders(updatedOrders);
    setStatusChange(null);
    showSuccess(
      isCancellationDecision
        ? approved
          ? "Cancellation approved"
          : "Cancellation request declined"
        : "Order status updated",
      isCancellationDecision
        ? approved
          ? "The order has been cancelled."
          : "The order remains active."
        : "",
    );
  };

  const saveDeliveryFee = async (order) => {
    if (!order.orderId) {
      showError("Delivery fee unavailable", "This legacy order has no Supabase order ID.");
      return;
    }
    const draftFee = deliveryFeeDrafts[order.id];
    if (typeof draftFee === "string" && !draftFee.trim()) {
      showError("Invalid delivery fee", "Enter a delivery fee, or enter 0 to confirm free delivery.");
      return;
    }
    const rawFee = draftFee ?? order.deliveryFee ?? 0;
    const fee = Number(rawFee);
    if (!Number.isFinite(fee) || fee < 0) {
      showError("Invalid delivery fee", "Enter a nonnegative numeric delivery fee.");
      return;
    }
    setSavingDeliveryFee(order.id);
    try {
      const result = await setOrderDeliveryFee(order.orderId, fee);
      const currentOrders = readOrders();
      const updatedOrders = currentOrders.map((current) =>
        String(current.id) === String(order.id)
          ? {
              ...current,
              deliveryFee: Number(result.deliveryFee),
              total: Number(result.total),
              deliveryFeeConfirmed: result.deliveryFeeConfirmed === true,
            }
          : current,
      );
      saveOrders(updatedOrders);
      setLocalOrders(updatedOrders);
      setServerOrders((current) =>
        current.map((serverOrder) =>
          String(serverOrder.orderId) === String(order.orderId)
            ? { ...serverOrder, deliveryFee: Number(result.deliveryFee), total: Number(result.total), deliveryFeeConfirmed: true }
            : serverOrder,
        ),
      );
      showSuccess("Delivery fee saved", `Updated total: ${formatMoney(Number(result.total))}`);
    } catch (error) {
      showError("Delivery fee could not be saved", error.message || "Please try again.");
    } finally {
      setSavingDeliveryFee(null);
    }
  };

  const saveDeliveryStatus = async (order, requestedStatus) => {
    if (!order.orderId) {
      showError("Delivery status unavailable", "This legacy order has no Supabase order ID.");
      return;
    }
    const currentStatus = getDeliveryStatus(order);
    const nextStatus = requestedStatus || getNextDeliveryStatus(currentStatus);
    if (!deliveryStatuses.includes(nextStatus) || nextStatus === currentStatus) return;
    setSavingDeliveryStatus(order.id);
    try {
      const result = await setEmployeeDeliveryStatus(order.orderId, nextStatus);
      setServerOrders((current) => current.map((serverOrder) => (
        String(serverOrder.orderId) === String(order.orderId)
          ? { ...serverOrder, deliveryStatus: result.deliveryStatus }
          : serverOrder
      )));
      try {
        const refreshedOrders = await loadEmployeeOrders();
        setServerOrders(refreshedOrders);
      } catch (refreshError) {
        showWarning(
          "Delivery status updated",
          `The status changed to ${result.deliveryStatus}, but the order list could not refresh. ${refreshError.message || "Please reload the page."}`,
        );
      }
      showSuccess("Delivery status updated", `Status: ${result.deliveryStatus}`);
    } catch (error) {
      showError("Delivery status could not be saved", error.message || "Please try again.");
    } finally {
      setSavingDeliveryStatus(null);
    }
  };

  const handleStatusSelection = (order, selectedStatus) => {
    if (order.orderType === "Delivery") {
      if (selectedStatus !== getDeliveryStatus(order)) {
        void saveDeliveryStatus(order, selectedStatus);
      }
      return;
    }
    if (order.orderType === "Dine-in" || order.orderType === "Pickup") {
      beginStatusChange(order.id, selectedStatus);
      return;
    }
    showError("Order type unavailable", "This order has no recognized order type, so its status cannot be updated.");
  };

  const openPaymentProof = async (review) => {
    if (paymentProofUrls[review.paymentId] || loadingPaymentProof === review.paymentId) return;
    setLoadingPaymentProof(review.paymentId);
    try {
      const url = await getEmployeePaymentProofUrl(review.orderId, review.paymentId);
      setPaymentProofUrls((current) => ({ ...current, [review.paymentId]: url }));
    } catch (error) {
      showError("Payment proof unavailable", error.message || "The payment proof could not be opened.");
    } finally {
      setLoadingPaymentProof(null);
    }
  };

  const togglePaymentHistory = async (orderId) => {
    if (paymentHistoryState.expanded[orderId]) {
      setPaymentHistoryState((current) => togglePaymentHistoryExpanded(current, orderId));
      return;
    }
    setPaymentHistoryState((current) => togglePaymentHistoryExpanded(current, orderId));
    if ((paymentHistoryState.entries[orderId] && !paymentHistoryState.entries[orderId].stale)
      || paymentHistoryState.loading[orderId]) return;
    const requestId = ++paymentHistoryRequestCounter.current;
    setPaymentHistoryState((current) => beginPaymentHistoryLoad(current, orderId, requestId));
    try {
      const payments = await loadEmployeePaymentHistory(orderId);
      setPaymentHistoryState((current) => completePaymentHistoryLoad(current, orderId, payments, requestId));
    } catch (error) {
      setPaymentHistoryState((current) => failPaymentHistoryLoad(
        current,
        orderId,
        error.message || "Payment history could not be loaded.",
        requestId,
      ));
    }
  };

  const refreshPaymentHistory = async (orderId) => {
    const requestId = ++paymentHistoryRequestCounter.current;
    setPaymentHistoryState((current) => beginPaymentHistoryLoad(current, orderId, requestId));
    try {
      const payments = await loadEmployeePaymentHistory(orderId);
      setPaymentHistoryState((current) => completePaymentHistoryLoad(current, orderId, payments, requestId));
    } catch (error) {
      setPaymentHistoryState((current) => failPaymentHistoryLoad(
        current,
        orderId,
        error.message || "Payment history could not be loaded.",
        requestId,
      ));
    }
  };

  const invalidateAffectedPaymentHistory = async (orderId) => {
    const isExpanded = paymentHistoryState.expanded[orderId] === true;
    setPaymentHistoryState((current) => invalidatePaymentHistory(current, orderId));
    if (isExpanded) await refreshPaymentHistory(orderId);
  };

  const decidePayment = async (review, decision) => {
    if (savingPaymentDecision) return;
    setSavingPaymentDecision(`${review.paymentId}:${decision}`);
    try {
      await resolveEmployeeGcashPayment(review.orderId, review.paymentId, decision);
      await invalidateAffectedPaymentHistory(review.orderId);
      setPaymentReviews((current) => current.filter((item) => item.paymentId !== review.paymentId));
      setPaymentProofUrls((current) => {
        const next = { ...current };
        delete next[review.paymentId];
        return next;
      });
      showSuccess(
        decision === "approve" ? "Payment approved" : "Payment rejected",
        decision === "approve" ? "The GCash payment is now marked Paid." : "The rejected payment was preserved for payment history.",
      );
      try {
        const [loadedOrders, loadedReviews] = await Promise.all([
          loadEmployeeOrders(),
          loadEmployeePaymentReviews(),
        ]);
        setServerOrders(loadedOrders);
        setPaymentReviews(loadedReviews);
      } catch (refreshError) {
        showWarning(
          "Payment decision saved",
          `The payment was ${decision === "approve" ? "approved" : "rejected"}, but the dashboard could not refresh. Please reload the page. ${refreshError.message || ""}`.trim(),
        );
      }
    } catch (error) {
      showError("Payment decision failed", error.message || "The payment decision could not be saved.");
    } finally {
      setSavingPaymentDecision(null);
    }
  };

  const confirmCashPayment = async (order) => {
    if (savingCashPayment || !order.orderId) return;
    let paymentId = getCashPaymentId(order);
    if (!paymentId) {
      setSavingCashPayment(order.orderId);
      try {
        const payments = await loadEmployeePaymentHistory(order.orderId);
        paymentId = getEligibleCashPaymentId(payments);
      } catch (error) {
        setSavingCashPayment(null);
        showError("Cash payment could not be confirmed", error.message || "The eligible payment record could not be loaded.");
        return;
      }
      if (!paymentId) {
        setSavingCashPayment(null);
        showError("Cash payment unavailable", "No eligible Unpaid Cash payment record was found.");
        return;
      }
    }
    const result = await showConfirm({
      title: "Mark Cash payment as Paid?",
      text: `Confirm receipt of ${formatMoney(Number(order.total || 0))} for order #${formatOrderId(order.id)}.`,
      confirmText: "Mark as Paid",
      cancelText: "Cancel",
    });
    if (!result.isConfirmed) {
      setSavingCashPayment(null);
      return;
    }
    setSavingCashPayment(paymentId);
    try {
      await markEmployeeCashPaymentPaid(order.orderId, paymentId);
      await invalidateAffectedPaymentHistory(order.orderId);
      const refreshedOrders = await loadEmployeeOrders();
      setServerOrders(refreshedOrders);
      showSuccess("Cash payment confirmed", "The payment is now marked Paid.");
    } catch (error) {
      showError("Cash payment could not be confirmed", error.message || "Please try again.");
    } finally {
      setSavingCashPayment(null);
    }
  };

  const logout = async (event) => {
    event?.preventDefault();
    const result = await showConfirm({
      title: "Log out?",
      text: "Are you sure you want to log out of your account?",
      confirmText: "Yes, log out",
      cancelText: "Stay logged in",
    });
    if (!result.isConfirmed) return;
    try {
      await signOut();
      showSuccess("Logged out successfully");
      navigate("/?login=admin");
    } catch {
      navigate("/?login=admin");
    }
  };

  const chartMax = Math.max(...salesByDay.map((day) => day.amount), 1);
  const dateLabel = today.toLocaleDateString("en", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  const stats = [
    {
      label: "Orders today",
      value: todaysOrders.length,
      note: "Orders received today",
      icon: "orders",
      tone: "red",
    },
    {
      label: "Today's order value",
      value: formatMoney(todaysValue),
      note: "Based on today's orders",
      icon: "cash",
      tone: "gold",
    },
    {
      label: "Pending orders",
      value: pendingCount,
      note: "Need your attention",
      icon: "clock",
      tone: "blue",
    },
    {
      label: "Menu items",
      value: menuItems.length,
      note: "Available in the catalog",
      icon: "package",
      tone: "green",
    },
  ];

  return (
    <div
      id="overview"
      className={embedded ? "contents" : "h-screen overflow-hidden bg-[#0B0B0F] text-[#F5F5F5]"}
    >
      <div className={embedded ? "contents" : "mx-auto flex h-screen max-w-[1600px] overflow-hidden"}>
        <aside className={embedded ? "hidden" : "hidden h-screen w-[248px] shrink-0 flex-col overflow-y-auto border-r border-white/[0.07] bg-[#111116] px-5 py-6 lg:fixed lg:left-0 lg:top-0 lg:flex"}>
           <Link
          to="/customer"
          className="mr-1 inline-flex min-w-0 shrink flex-col leading-none no-underline sm:mr-6"
        >
          <h1 className="hero-heading mb-1 italic">
                      <span className="hero-brand block text-[clamp(42px,10vw,80px)] text-[#F5F5F5]">
                        Motopot&apos;s
                      </span>
                      <span className="mt-0 block text-[clamp(24px,4.5vw,28px)] text-[#F5F5F5]">
                        <span className="hero-accent">Food House</span>
                      </span>
          </h1>
        </Link>

          <nav aria-label="Admin navigation" className="space-y-1">
            <a
              href="#overview"
              onClick={(event) => scrollToSection(event, "overview")}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm no-underline ${activeSection === "overview" ? "bg-[#E63946]/10 font-bold text-[#FF727D]" : "font-semibold text-[#A1A1AA] transition hover:bg-white/[0.04] hover:text-white"}`}
            >
              <Icon name="overview" className="h-[18px] w-[18px]" /> Overview
            </a>
            <a
              href="#orders"
              onClick={(event) => scrollToSection(event, "orders")}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm no-underline ${activeSection === "orders" ? "bg-[#E63946]/10 font-bold text-[#FF727D]" : "font-semibold text-[#A1A1AA] transition hover:bg-white/[0.04] hover:text-white"}`}
            >
              <Icon name="orders" className="h-[18px] w-[18px]" /> Orders
              {pendingCount > 0 && (
                <span className="ml-auto rounded-full bg-[#E63946] px-2 py-0.5 text-[10px] font-extrabold text-white">
                  {pendingCount}
                </span>
              )}
            </a>
            <a
              href="#menu"
              onClick={(event) => scrollToSection(event, "menu")}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm no-underline ${activeSection === "menu" ? "bg-[#E63946]/10 font-bold text-[#FF727D]" : "font-semibold text-[#A1A1AA] transition hover:bg-white/[0.04] hover:text-white"}`}
            >
              <Icon name="menu" className="h-[18px] w-[18px]" /> Menu catalog
            </a>
            <a
              href="#inventory"
              onClick={(event) => scrollToSection(event, "inventory")}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm no-underline ${activeSection === "inventory" ? "bg-[#E63946]/10 font-bold text-[#FF727D]" : "font-semibold text-[#A1A1AA] transition hover:bg-white/[0.04] hover:text-white"}`}
            >
              <Icon name="package" className="h-[18px] w-[18px]" /> Inventory
            </a>
            <a
              href="#performance"
              onClick={(event) => scrollToSection(event, "performance")}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm no-underline ${activeSection === "performance" ? "bg-[#E63946]/10 font-bold text-[#FF727D]" : "font-semibold text-[#A1A1AA] transition hover:bg-white/[0.04] hover:text-white"}`}
            >
              <Icon name="chart" className="h-[18px] w-[18px]" /> Performance
            </a>
          </nav>

          <div className="mt-auto space-y-1 border-t border-white/[0.08] pt-3">
            <Link
              to="/staff/settings"
              className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold text-[#A1A1AA] no-underline transition hover:bg-white/[0.04] hover:text-white"
            >
              <Icon name="settings" className="h-[18px] w-[18px]" /> Settings
            </Link>
            <button
              type="button"
              onClick={logout}
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-[#FF727D] transition hover:bg-[#E63946]/10"
            >
              <Icon name="logout" className="h-[18px] w-[18px]" /> Logout
            </button>
          </div>
        </aside>

        <main
          ref={mainRef}
          className={embedded ? "min-w-0 overflow-x-hidden" : "admin-main-content min-w-0 flex-1 px-4 pb-3 pt-5 sm:px-7 lg:px-10 lg:pb-3 lg:pt-8"}
        >
          {!embedded && <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="m-0 text-xs font-bold text-[#85858F]">
                {dateLabel}
              </p>
                <h1 className="mb-0 mt-1 font-heading text-2xl sm:text-[30px]">
                Dashboard overview
              </h1>
            </div>
            <div className="flex items-center gap-2 sm:gap-4">
              <button
                type="button"
                onClick={(event) => scrollToSection(event, "orders")}
                className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-[#15151C] text-[#B8B8C0] transition hover:text-white"
                aria-label={`${pendingCount} pending orders`}
              >
                <Icon name="bell" />
                {pendingCount > 0 && (
                  <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#E63946] ring-2 ring-[#15151C]" />
                )}
              </button>
            </div>
          </header>}

          {!embedded && <nav
            aria-label="Quick navigation"
            className="mb-6 flex gap-2 overflow-x-auto lg:hidden"
          >
            {[
              ["Overview", "overview"],
              ["Orders", "orders"],
              ["Menu", "menu"],
              ["Inventory", "inventory"],
              ["Performance", "performance"],
            ].map(([label, id]) => (
              <a
                key={id}
                href={`#${id}`}
                onClick={(event) => scrollToSection(event, id)}
                className={`shrink-0 rounded-full border px-4 py-2 text-xs font-bold no-underline ${activeSection === id ? "border-[#E63946]/40 bg-[#E63946]/15 text-[#FF727D]" : "border-white/[0.08] bg-[#15151C] text-[#C3C3CA]"}`}
              >
                {label}
              </a>
            ))}
            <Link
              to="/staff/settings"
              className="shrink-0 rounded-full border border-white/[0.08] bg-[#15151C] px-4 py-2 text-xs font-bold text-[#C3C3CA] no-underline"
            >
              Settings
            </Link>
            <button
              type="button"
              onClick={logout}
              className="shrink-0 rounded-full border border-[#E63946]/30 bg-[#E63946]/10 px-4 py-2 text-xs font-bold text-[#FF727D]"
            >
              Logout
            </button>
          </nav>}

          {embedded && showPageHeading && <div className="mb-5"><h2 className="m-0 text-xl font-extrabold">{page === "order-history" ? "Order History" : page === "orders" ? "Orders" : page === "inventory" ? "Inventory" : page === "performance" ? "Performance" : page === "sales-reports" ? "Sales Reports" : "Dashboard overview"}</h2></div>}

          <section className={`${page === "overview" ? "" : "hidden"} relative mb-6 overflow-hidden rounded-2xl border border-[#E63946]/20 bg-gradient-to-br from-[#35181D] via-[#20161A] to-[#17171D] px-5 py-5 sm:px-7 sm:py-6`}>
            <div className="pointer-events-none absolute -right-10 -top-20 h-56 w-56 rounded-full bg-[#E63946]/10 blur-3xl" />
            <div className="relative flex flex-wrap items-center justify-between gap-5">
              <div>
                <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[1.2px] text-[#D2BFC1]">
                  Admin workspace
                </span>
                <h2 className="mb-0 mt-3 font-heading text-xl sm:text-2xl">
                  Good food. Good to see you.
                </h2>
                <p className="mb-0 mt-1.5 text-sm text-[#C1AEB0]">
                  Here&apos;s what&apos;s happening at Motopot&apos;s today.
                </p>
              </div>
              <a
                href="#orders"
                onClick={(event) => scrollToSection(event, "orders")}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#E63946] px-4 text-sm font-extrabold text-white no-underline shadow-lg shadow-[#E63946]/15 transition hover:-translate-y-0.5 hover:bg-[#C92D3A]"
              >
                View orders <Icon name="arrow" className="h-4 w-4" />
              </a>
            </div>
          </section>

          <section
            aria-label="Store metrics"
            className={`${page === "overview" ? "" : "hidden"} mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4`}
          >
            {stats.map((stat) => (
              <article
                key={stat.label}
                className="rounded-2xl border border-white/[0.07] bg-[#141419] p-4 sm:p-5"
              >
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-xl ${stat.tone === "red" ? "bg-[#E63946]/15 text-[#FF727D]" : stat.tone === "gold" ? "bg-amber-400/10 text-amber-300" : stat.tone === "blue" ? "bg-sky-400/10 text-sky-300" : "bg-emerald-400/10 text-emerald-300"}`}
                  >
                    <Icon name={stat.icon} className="h-[18px] w-[18px]" />
                  </span>
                  <span className="mt-1 text-[10px] font-extrabold uppercase tracking-[1px] text-[#70707A]">
                    Overview
                  </span>
                </div>
                <p className="mb-0 mt-4 text-[clamp(21px,3vw,27px)] font-extrabold leading-none tracking-tight">
                  {stat.value}
                </p>
                <p className="mb-0 mt-2 text-xs font-bold text-[#CACAD0]">
                  {stat.label}
                </p>
                <p className="mb-0 mt-1 text-[11px] text-[#777781]">
                  {stat.note}
                </p>
              </article>
            ))}
          </section>

          <section
            id="performance"
            className={`${page === "overview" || page === "performance" || page === "sales-reports" ? "" : "hidden"} mb-6 scroll-mt-24 grid gap-4 xl:grid-cols-[1.55fr_1fr]`}
          >
            <article className="rounded-2xl border border-white/[0.07] bg-[#141419] p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="m-0 text-base font-extrabold">Order value</h2>
                  <p className="mb-0 mt-1 text-xs text-[#85858F]">
                    Daily order totals · last 7 days
                  </p>
                </div>
                <span className="rounded-lg border border-white/[0.07] bg-[#1B1B22] px-2.5 py-1.5 text-[11px] font-bold text-[#B5B5BE]">
                  This week{" "}
                  <Icon name="chevron" className="ml-1 inline h-3 w-3" />
                </span>
              </div>
              <div className="mt-6 flex h-40 items-end gap-3 sm:gap-5">
                {salesByDay.map((day) => (
                  <div
                    key={day.label}
                    className="flex h-full flex-1 flex-col items-center justify-end gap-2"
                  >
                    <span className="text-[9px] font-semibold text-[#777781]">
                      {day.amount ? formatMoney(day.amount) : ""}
                    </span>
                    <div className="flex h-[112px] w-full items-end rounded-t-md bg-[#1B1B22]">
                      <div
                        className={`w-full rounded-t-md transition-all ${day.isToday ? "bg-gradient-to-t from-[#C92D3A] to-[#FF6B75]" : "bg-gradient-to-t from-[#492027] to-[#9E3943]"}`}
                        style={{
                          height: `${day.amount ? Math.max((day.amount / chartMax) * 100, 8) : 3}%`,
                        }}
                        title={`${day.label}: ${formatMoney(day.amount)}`}
                      />
                    </div>
                    <span
                      className={`text-[10px] font-bold ${day.isToday ? "text-[#FF727D]" : "text-[#777781]"}`}
                    >
                      {day.label}
                    </span>
                  </div>
                ))}
              </div>
            </article>

            <article className="rounded-2xl border border-white/[0.07] bg-[#141419] p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="m-0 text-base font-extrabold">
                    Popular items
                  </h2>
                  <p className="mb-0 mt-1 text-xs text-[#85858F]">
                    By quantity ordered
                  </p>
                </div>
                <span className="rounded-lg bg-[#E63946]/10 px-2.5 py-1.5 text-[11px] font-extrabold text-[#FF8A93]">
                  {menuItems.length} items
                </span>
              </div>
              <div className="mt-4 space-y-3">
                {(topItems.length
                  ? topItems
                  : menuItems
                      .slice(0, 3)
                      .map((item) => ({ ...item, quantity: 0 }))
                ).map((item, index) => (
                  <div key={item.name} className="flex items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#202027] text-xs font-extrabold text-[#8E8E98]">
                      0{index + 1}
                    </span>
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#202027]">
                      {item.image && (
                        <ImageWithSkeleton
                          src={item.image}
                          alt=""
                          className="h-full w-full object-contain p-1"
                        />
                      )}
                      {!item.image && (
                        <Icon
                          name="package"
                          className="h-4 w-4 text-[#797983]"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="m-0 truncate text-xs font-bold">
                        {item.name}
                      </p>
                      <p className="mb-0 mt-1 text-[10px] text-[#A1A1AA]">
                        {getProductPriceLabel(item)}{" "}
                        <span className="text-[#777781]">
                          ·{" "}
                          {item.quantity
                            ? `${item.quantity} sold`
                            : "No orders yet"}
                        </span>
                      </p>
                    </div>
                    <span className="text-xs font-extrabold text-[#B8B8C0]">
                      {item.quantity}
                    </span>
                  </div>
                ))}
              </div>
            </article>
          </section>

          <div className={`${["overview", "menu", "categories", "customizations"].includes(page) ? "" : "hidden"} mb-6`}>
            <AdminMenuCatalog />
          </div>

          <section
            id="inventory"
            className={`${page === "overview" || page === "inventory" ? "" : "hidden"} mb-6 scroll-mt-24 overflow-hidden rounded-2xl border border-white/[0.07] bg-[#141419]`}
          >
            <div className="flex flex-col gap-4 border-b border-white/[0.07] px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div>
                <h2 className="m-0 text-base font-extrabold">Inventory</h2>
                <p className="mb-0 mt-1 text-xs text-[#85858F]">
                  Review menu catalog stock items.
                </p>
              </div>
            </div>
            <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3 sm:p-5">
              {menuItems.map((item) => (
                <article
                  key={item.id}
                  className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A1A20] p-3"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#202027]">
                    {item.image && (
                      <ImageWithSkeleton
                        src={item.image}
                        alt=""
                        className="h-full w-full object-contain p-1"
                      />
                    )}
                    {!item.image && (
                      <Icon name="package" className="h-4 w-4 text-[#797983]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="m-0 truncate text-xs font-bold">
                      {item.name}
                    </p>
                    <p className="mb-0 mt-1 text-[10px] text-[#85858F]">
                      Available in menu catalog
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section
            id="orders"
            className={`${["overview", "orders", "order-history"].includes(page) ? "" : "hidden"} scroll-mt-24 overflow-hidden rounded-2xl border border-white/[0.07] bg-[#141419]`}
          >
            <div className="flex flex-col gap-4 border-b border-white/[0.07] px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div>
                {page !== "order-history" && <h2 className="m-0 text-base font-extrabold">Recent orders</h2>}
                <p className="mb-0 mt-1 text-xs text-[#85858F]">
                  {page === "order-history"
                    ? "All orders stay here with every status change. Completed or cancelled orders leave the active Orders queue."
                    : "Active orders stay here until marked Completed or Cancelled."}
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <label className="relative min-w-0 sm:w-52">
                  <span className="sr-only">
                    Search orders by number or customer
                  </span>
                  <Icon
                    name="search"
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#777781]"
                  />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search orders..."
                    className="h-10 w-full rounded-xl border border-white/[0.08] bg-[#1B1B22] pl-9 pr-3 text-xs text-white outline-none placeholder:text-[#777781] focus:border-[#E63946]/60"
                  />
                </label>
                <label>
                  <span className="sr-only">Filter orders by status</span>
                  <select
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value)}
                    className="h-10 w-full rounded-xl border border-white/[0.08] bg-[#1B1B22] px-3 text-xs font-semibold text-[#C4C4CB] outline-none focus:border-[#E63946]/60 sm:w-auto"
                  >
                    {["All statuses", "Cancellation Requested", ...orderStatuses].map((status) => (
                      <option key={status}>{status}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            {serverOrderError && (
              <p className="m-0 border-b border-amber-400/20 bg-amber-400/5 px-5 py-3 text-xs font-semibold text-amber-200 sm:px-6">
                {serverOrderError}
              </p>
            )}

            {paymentReviewError && (
              <p className="m-0 border-b border-amber-400/20 bg-amber-400/5 px-5 py-3 text-xs font-semibold text-amber-200 sm:px-6">
                {paymentReviewError}
              </p>
            )}

            <div className="border-b border-white/[0.07] px-5 py-5 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="m-0 text-sm font-extrabold">GCash payment review</h3>
                  <p className="mb-0 mt-1 text-xs text-[#85858F]">Pending GCash submissions require staff or owner verification.</p>
                </div>
                <span className="rounded-full bg-amber-400/10 px-2.5 py-1 text-[10px] font-bold text-amber-200">{paymentReviews.length} pending</span>
              </div>
              {paymentReviewsLoading ? (
                <PaymentReviewSkeleton />
              ) : paymentReviews.length === 0 ? (
                <p className="mb-0 mt-4 text-xs text-[#85858F]">No GCash payments are waiting for review.</p>
              ) : (
                <div className="mt-4 space-y-3">
                  {paymentReviews.map((review) => {
                    const proofUrl = paymentProofUrls[review.paymentId];
                    return (
                      <article key={review.paymentId} className="rounded-xl border border-white/[0.07] bg-[#1B1B22] p-4">
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                          <div className="min-w-0 space-y-1 text-xs">
                            <p className="m-0 font-extrabold text-white">Order #{review.orderNo || review.orderId}</p>
                            <p className="m-0 text-[#C5C5CC]">{review.customer?.name || "Customer"} · {formatMoney(Number(review.amount) || 0)}</p>
                            <p className="m-0 text-[#A1A1AA]">Reference: <span className="font-bold text-white">{review.referenceNumber || "Not provided"}</span></p>
                            <p className="m-0 text-[#85858F]">Submitted: {review.submittedAt ? new Date(review.submittedAt).toLocaleString() : "Date unavailable"}</p>
                            {review.deliveryAddress?.formatted && <p className="m-0 text-[#85858F]">Delivery: {review.deliveryAddress.formatted}</p>}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button type="button" onClick={() => openPaymentProof(review)} disabled={!review.proofPathAvailable || loadingPaymentProof === review.paymentId} className="rounded-lg border border-white/[0.1] px-3 py-2 text-[10px] font-bold text-[#D1D1D6] disabled:cursor-not-allowed disabled:opacity-50">
                              {loadingPaymentProof === review.paymentId ? "Opening…" : proofUrl ? "Proof opened" : "View proof"}
                            </button>
                            <button type="button" onClick={() => decidePayment(review, "reject")} disabled={Boolean(savingPaymentDecision)} className="rounded-lg border border-red-400/30 px-3 py-2 text-[10px] font-bold text-red-200 disabled:cursor-not-allowed disabled:opacity-50">
                              {savingPaymentDecision === `${review.paymentId}:reject` ? "Rejecting…" : "Reject"}
                            </button>
                            <button type="button" onClick={() => decidePayment(review, "approve")} disabled={Boolean(savingPaymentDecision)} className="rounded-lg bg-emerald-400/15 px-3 py-2 text-[10px] font-bold text-emerald-200 disabled:cursor-not-allowed disabled:opacity-50">
                              {savingPaymentDecision === `${review.paymentId}:approve` ? "Approving…" : "Approve"}
                            </button>
                          </div>
                        </div>
                        {proofUrl && <img src={proofUrl} alt={`GCash proof for order ${review.orderNo || review.orderId}`} className="mt-4 max-h-80 max-w-full rounded-lg border border-white/[0.08] object-contain" />}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>

            {ordersLoading ? (
              <>
                <div className="hidden md:block">
                  <OrderTableSkeleton />
                </div>
                <div className="md:hidden">
                  <OrderTableSkeleton mobile />
                </div>
              </>
            ) : filteredOrders.length === 0 ? (
              <div className="px-5 py-12 text-center sm:px-6">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#202027] text-[#92929B]">
                  <Icon name="orders" className="h-6 w-6" />
                </span>
                <h3 className="mb-0 mt-4 text-sm font-extrabold">
                  {orders.length
                    ? "No matching orders"
                    : "Your orders will show up here"}
                </h3>
                <p className="mb-0 mt-1 text-xs text-[#85858F]">
                  {orders.length
                    ? "Try a different search or status filter."
                    : "New customer orders will appear here as soon as they are placed."}
                </p>
                {!orders.length && (
                  <Link
                    to="/customer"
                    className="mt-4 inline-flex text-xs font-extrabold text-[#FF727D] no-underline hover:text-white"
                  >
                    Open customer menu{" "}
                    <span className="ml-1" aria-hidden="true">
                      →
                    </span>
                  </Link>
                )}
              </div>
            ) : (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table
                    className={`w-full ${page === "order-history" ? "min-w-[900px]" : "min-w-[720px]"} border-collapse text-left`}
                  >
                    <thead>
                      <tr className="text-[10px] font-extrabold uppercase tracking-[1px] text-[#777781]">
                        <th className="px-6 py-3.5">Order</th>
                        <th className="px-4 py-3.5">Customer</th>
                        <th className="px-4 py-3.5">Items</th>
                        <th className="px-4 py-3.5">Order Type</th>
                        <th className="px-4 py-3.5">Total</th>
                        <th className="px-4 py-3.5">Delivery fee</th>
                        <th className="px-4 py-3.5">Payment</th>
                        <th className="px-4 py-3.5">Order Status</th>
                        {page === "order-history" && (
                          <th className="px-4 py-3.5">Status changes</th>
                        )}
                        <th className="px-6 py-3.5 text-right">Update</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredOrders.map((order) => (
                        <tr
                          key={order.id}
                          className="border-t border-white/[0.05] text-xs"
                        >
                          <td className="px-6 py-4 font-extrabold">
                            #{formatOrderId(order.id)}
                          </td>
                          <td className="px-4 py-4 text-[#C5C5CC]">
                            {getCustomerName(order)}
                            {order.orderType === "Delivery" && getDeliveryAddress(order) && (
                              <p className="mb-0 mt-1 max-w-[220px] text-[10px] text-[#85858F]">
                                {getDeliveryAddress(order)}
                              </p>
                            )}
                          </td>
                          <td className="min-w-0 max-w-[210px] whitespace-normal break-words px-4 py-4 text-[#9999A2]">
                            {getOrderItems(order)
                              .map((item) => `${item.name} × ${item.quantity}`)
                              .join(", ") || "—"}
                          </td>
                          <td className="px-4 py-4 text-[#C5C5CC]">
                            {formatOrderType(order.orderType)}
                          </td>
                          <td className="px-4 py-4 font-extrabold">
                            {formatMoney(order.total)}
                          </td>
                          <td className="px-4 py-3">
                              {order.orderType === "Delivery" ? (
                                <div className="space-y-1">
                                  <div className="mt-1 flex items-center gap-1">
                                    <label className="sr-only" htmlFor={`delivery-fee-desktop-${order.id}`}>Delivery fee</label>
                                 <input
                                   id={`delivery-fee-desktop-${order.id}`}
                                   type="number"
                                   min="0"
                                   step="0.01"
                                   value={deliveryFeeDrafts[order.id] ?? order.deliveryFee ?? 0}
                                   onChange={(event) => setDeliveryFeeDrafts((current) => ({ ...current, [order.id]: event.target.value }))}
                                   className="w-20 rounded-lg border border-white/[0.08] bg-[#1B1B22] px-2 py-1.5 text-[10px] text-white"
                                   aria-label={`Delivery fee for order ${formatOrderId(order.id)}`}
                                   disabled={!order.orderId || savingDeliveryFee === order.id || order.deliveryFeeConfirmed === true}
                                 />
                                    <button type="button" onClick={() => saveDeliveryFee(order)} disabled={!order.orderId || savingDeliveryFee === order.id || order.deliveryFeeConfirmed === true} className="rounded-lg bg-[#E63946]/15 px-2 py-1.5 text-[10px] font-bold text-[#FF8A93] disabled:opacity-50">Save</button>
                                  </div>
                                  <span className={`mt-1 block text-[10px] font-bold ${order.deliveryFeeConfirmed === true ? "text-emerald-300" : "text-yellow-200"}`}>{order.deliveryFeeConfirmed === true ? "Confirmed" : "Pending"}</span>
                                </div>
                              ) : (
                                "—"
                              )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="space-y-1">
                              {canMarkCashPaymentPaid(order) && (
                                  <button type="button" onClick={() => confirmCashPayment(order)} disabled={isCashPaymentSaving(savingCashPayment, order)} className="mt-2 w-full rounded-lg bg-emerald-500/15 px-2.5 py-2 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50">
                                    {isCashPaymentSaving(savingCashPayment, order) ? "Loading…" : "Mark as Paid"}
                                  </button>
                              )}
                              <PaymentHistoryPanel
                                order={order}
                                payments={paymentHistoryState.entries[order.orderId]?.payments || []}
                                loading={paymentHistoryState.loading[order.orderId] === true}
                                error={paymentHistoryState.entries[order.orderId]?.error}
                                expanded={paymentHistoryState.expanded[order.orderId] === true}
                                onToggle={togglePaymentHistory}
                                onRetry={refreshPaymentHistory}
                              />
                            </div>
                          </td>
                          <td className="px-4 py-4">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${getUpdateStatusClass(order)}`}
                            >
                              {getUpdateStatusLabel(order)}: {getUpdateStatusValue(order) || getOrderStatus(order)}
                            </span>
                          </td>
                          {page === "order-history" && (
                            <td className="px-4 py-4">
                              <ol className="space-y-1">
                                {getOrderStatusHistory(order).map(
                                  (entry, index) => (
                                    <li
                                      key={`${entry.status}-${entry.timestamp || index}`}
                                      className="text-[10px] text-[#C5C5CC]"
                                    >
                                      <p className="m-0">
                                        <span className="font-bold">{entry.status}</span>
                                        <time className="ml-1 text-[#85858F]">
                                          {formatStatusTimestamp(entry.timestamp) || "Time not recorded"}
                                        </time>
                                      </p>
                                      {entry.remarks && (
                                        <p className="mb-0 mt-0.5 whitespace-pre-wrap text-[#A1A1AA]">
                                          Remarks: {entry.remarks}
                                        </p>
                                      )}
                                    </li>
                                  ),
                                )}
                              </ol>
                            </td>
                          )}
                          <td className="px-6 py-4 text-right">
                            <div className="flex flex-wrap justify-end gap-2">
                              {getOrderStatus(order) === "Cancellation Requested" ? (
                              <div className="flex justify-end gap-2">
                                <button type="button" onClick={() => resolveCancellationRequest(order.id, true)} className="rounded-lg bg-emerald-500/15 px-2.5 py-2 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25">Approve</button>
                                <button type="button" onClick={() => resolveCancellationRequest(order.id, false)} className="rounded-lg border border-white/[0.08] px-2.5 py-2 text-[10px] font-bold text-[#D1D1D6] hover:bg-[#1B1B22]">Decline</button>
                              </div>
                            ) : (
                              <label>
                                <span className="sr-only">{getUpdateStatusLabel(order)} for order {formatOrderId(order.id)}</span>
                                <select
                                  value={getUpdateStatusValue(order)}
                                  onChange={(event) => handleStatusSelection(order, event.target.value)}
                                  disabled={!getUpdateStatusOptions(order) || savingDeliveryStatus === order.id}
                                  className="max-w-[150px] rounded-lg border border-white/[0.08] bg-[#1B1B22] px-2 py-2 text-[10px] font-bold text-[#D1D1D6] outline-none focus:border-[#E63946]/60"
                                >
                                  {(getUpdateStatusOptions(order) || [""]).map((status) => (
                                    <option key={status} value={status}>{status || "Order type unavailable"}</option>
                                  ))}
                                </select>
                              </label>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-3 p-4 md:hidden">
                  {filteredOrders.map((order) => (
                    <article
                      key={order.id}
                      className="rounded-xl border border-white/[0.06] bg-[#1A1A20] p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="m-0 text-xs font-extrabold">
                            Order #{formatOrderId(order.id)}
                          </p>
                          <p className="mb-0 mt-1 text-[11px] text-[#85858F]">
                            {getCustomerName(order)}
                          </p>
                          {order.orderType === "Delivery" && getDeliveryAddress(order) && (
                            <p className="mb-0 mt-1 text-[10px] text-[#85858F]">
                              {getDeliveryAddress(order)}
                            </p>
                          )}
                        </div>
                        <span className="text-xs font-extrabold text-[#FF8A93]">
                          {formatMoney(order.total)}
                        </span>
                      </div>
                      {order.orderType === "Delivery" && (
                        <div className="mb-3 space-y-1 text-[10px]">
                          <div className="mt-1 flex items-center gap-1">
                            <label className="sr-only" htmlFor={`delivery-fee-${order.id}`}>Delivery fee</label>
                          <input
                            id={`delivery-fee-${order.id}`}
                            type="number"
                            min="0"
                            step="0.01"
                            value={deliveryFeeDrafts[order.id] ?? order.deliveryFee ?? 0}
                            onChange={(event) => setDeliveryFeeDrafts((current) => ({ ...current, [order.id]: event.target.value }))}
                            className="w-24 rounded-lg border border-white/[0.08] bg-[#141419] px-2 py-1.5 text-white"
                            disabled={!order.orderId || savingDeliveryFee === order.id || order.deliveryFeeConfirmed === true}
                          />
                            <button type="button" onClick={() => saveDeliveryFee(order)} disabled={!order.orderId || savingDeliveryFee === order.id || order.deliveryFeeConfirmed === true} className="rounded-lg bg-[#E63946]/15 px-2.5 py-1.5 font-bold text-[#FF8A93] disabled:opacity-50">Save</button>
                          </div>
                          <span className={`mt-1 block font-bold ${order.deliveryFeeConfirmed === true ? "text-emerald-300" : "text-yellow-200"}`}>{order.deliveryFeeConfirmed === true ? "Confirmed" : "Pending"}</span>
                        </div>
                      )}
                      <p className="mb-3 mt-3 min-w-0 whitespace-normal break-words text-[11px] text-[#9999A2]">
                        {getOrderItems(order)
                          .map((item) => `${item.name} × ${item.quantity}`)
                          .join(", ") || "No item details"}
                      </p>
                      <p className="mb-2 text-[10px] font-bold text-[#D1D1D6]">Order Type: {formatOrderType(order.orderType)}</p>
                      <div className="mb-3 space-y-1 text-[10px]">
                        {canMarkCashPaymentPaid(order) && (
                          <button type="button" onClick={() => confirmCashPayment(order)} disabled={isCashPaymentSaving(savingCashPayment, order)} className="mt-2 w-full rounded-lg bg-emerald-500/15 px-3 py-2 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50">
                            {isCashPaymentSaving(savingCashPayment, order) ? "Loading…" : "Mark as Paid"}
                          </button>
                        )}
                        <PaymentHistoryPanel
                          order={order}
                          payments={paymentHistoryState.entries[order.orderId]?.payments || []}
                          loading={paymentHistoryState.loading[order.orderId] === true}
                          error={paymentHistoryState.entries[order.orderId]?.error}
                          expanded={paymentHistoryState.expanded[order.orderId] === true}
                          onToggle={togglePaymentHistory}
                          onRetry={refreshPaymentHistory}
                        />
                      </div>
                      <div className="mb-3 rounded-lg bg-[#141419] p-3 text-[10px]">
                        <p className="m-0 font-bold text-[#D1D1D6]">
                          {getUpdateStatusLabel(order)}: {getUpdateStatusValue(order) || getOrderStatus(order)}
                        </p>
                        {page === "order-history" && (
                          <ol className="mt-2 space-y-1">
                            {getOrderStatusHistory(order).map(
                              (entry, index) => (
                                <li
                                  key={`${entry.status}-${entry.timestamp || index}`}
                                  className="text-[#C5C5CC]"
                                >
                                  <p className="m-0">
                                    <span className="font-bold">{entry.status}</span>
                                    <time className="ml-1 text-[#85858F]">
                                      {formatStatusTimestamp(entry.timestamp) || "Time not recorded"}
                                    </time>
                                  </p>
                                  {entry.remarks && (
                                    <p className="mb-0 mt-0.5 whitespace-pre-wrap text-[#A1A1AA]">
                                      Remarks: {entry.remarks}
                                    </p>
                                  )}
                                </li>
                              ),
                            )}
                          </ol>
                        )}
                      </div>
                      {getOrderStatus(order) === "Cancellation Requested" ? (
                        <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
                          <button type="button" onClick={() => resolveCancellationRequest(order.id, true)} className="rounded-lg bg-emerald-500/15 px-3 py-2 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25">Approve cancellation</button>
                          <button type="button" onClick={() => resolveCancellationRequest(order.id, false)} className="rounded-lg border border-white/[0.08] px-3 py-2 text-[10px] font-bold text-[#D1D1D6] hover:bg-[#141419]">Decline request</button>
                        </div>
                      ) : (
                        <label className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3 text-[10px] font-bold text-[#85858F]">
                          {getUpdateStatusLabel(order)}
                          <select
                            value={getUpdateStatusValue(order)}
                            onChange={(event) => handleStatusSelection(order, event.target.value)}
                            disabled={!getUpdateStatusOptions(order) || savingDeliveryStatus === order.id}
                            className="rounded-lg border border-white/[0.08] bg-[#141419] px-2 py-2 text-[10px] font-bold text-[#D1D1D6] outline-none focus:border-[#E63946]/60"
                          >
                            {(getUpdateStatusOptions(order) || [""]).map((status) => (
                              <option key={status} value={status}>{status || "Order type unavailable"}</option>
                            ))}
                          </select>
                        </label>
                      )}
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>

          {!embedded && <footer className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#686872]">
            <h1 className="hero-heading mb-1 italic">
                      <span className="hero-brand block text-[clamp(42px,10vw,80px)] text-[#F5F5F5]">
                        Motopot&apos;s
                      </span>
                      <span className="mt-0 block text-[clamp(24px,4.5vw,28px)] text-[#F5F5F5]">
                        <span className="hero-accent">Food House</span>
                      </span>
            </h1>
            <Link
              to="/staff"
              className="font-bold text-[#85858F] no-underline hover:text-white"
            >
              Back to dashboard
            </Link>
          </footer>}
        </main>
      </div>
      {statusChange && (
        <div
          className="mobile-modal-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setStatusChange(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="statusChangeTitle"
            className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#15151C] p-5 shadow-2xl sm:p-6"
          >
            <h2 id="statusChangeTitle" className="m-0 text-lg font-extrabold">
              {statusChange.cancellationDecision === true
                ? "Approve cancellation"
                : statusChange.cancellationDecision === false
                  ? "Decline cancellation request"
                  : `Change status to ${statusChange.status}`}
            </h2>
            <p className="mb-0 mt-2 text-sm text-[#A1A1AA]">
              {statusChange.cancellationDecision === true
                ? "This will cancel the order."
                : statusChange.cancellationDecision === false
                  ? "The order will return to its previous status."
                  : `Order #${formatOrderId(statusChange.orderId)} will be updated.`}
            </p>
            <form onSubmit={saveStatusChange} className="mt-4 space-y-3">
              <label className="block text-xs font-bold text-[#A1A1AA]">
                Remarks <span className="font-normal text-[#777781]">(optional)</span>
                <textarea
                  value={statusRemarks}
                  onChange={(event) => setStatusRemarks(event.target.value)}
                  rows="3"
                  maxLength="500"
                  className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60"
                />
              </label>
              {statusChangeError && (
                <p role="alert" className="m-0 text-xs font-semibold text-rose-300">
                  {statusChangeError}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStatusChange(null)}
                  className="rounded-lg border border-white/10 px-4 py-2.5 text-sm font-bold text-[#A1A1AA]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingStatus}
                  className="rounded-lg bg-[#E63946] px-4 py-2.5 text-sm font-extrabold text-white"
                >
                  {statusChange.cancellationDecision === true
                    ? "Approve cancellation"
                    : statusChange.cancellationDecision === false
                      ? "Decline request"
                      : savingStatus ? "Saving…" : "Save status change"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}

export default AdminDashboard;
