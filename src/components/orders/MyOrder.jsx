import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import CustomerNavbar from "../customer/customernavbar";
import { Skeleton } from "../common/Skeleton";
import { formatMoney } from "../../data/menuData";
import { getOrderHistoryDeliveryAddress } from "../../data/orderHistoryAddress";
import {
  ORDERS_UPDATED_EVENT,
  formatOrderId,
  readOrders,
  recordOrderStatus,
  saveOrders,
} from "../../data/orderStorage";
import { showConfirm, showError, showSuccess } from "../../utils/swal";
import { uploadPaymentProof } from "../../data/paymentProofStorage";
import {
  clearGcashPaymentRetryAttempt,
  createGcashPaymentAttemptKey,
  getOrCreateGcashPaymentRetryAttempt,
  loadCustomerOrders,
  loadCustomerDeliveryHistory,
  requestCustomerOrderCancellation,
  retryCustomerGcashPayment,
  submitCustomerGcashPayment,
  setGcashPaymentRetryProofPath,
} from "../../data/orderSubmissionService";

const money = formatMoney;

const statusStyles = {
  Pending: "bg-[#22222B] text-[#F5F5F5]",
  "Pending Confirmation": "bg-[#22222B] text-[#F5F5F5]",
  "Cancellation Requested": "bg-amber-500/15 text-amber-200",
  Preparing: "bg-[#E63946]/20 text-[#F5F5F5]",
  "Ready for Pickup": "bg-[#22222B] text-[#F5F5F5]",
  Completed: "bg-green-500/20 text-green-300",
  Cancelled: "bg-red-500/20 text-red-300",
};

const paymentStyles = {
  Unpaid: "bg-yellow-500/15 text-yellow-200",
  "Pending Verification": "bg-yellow-500/15 text-yellow-200",
  Paid: "bg-green-500/15 text-green-300",
  Rejected: "bg-red-500/15 text-red-300",
  Refunded: "bg-blue-500/15 text-blue-300",
};

const getOrderStatus = (order) => String(order.orderStatus || order.status || "Pending").trim();
const isCancellableStatus = (status) => ["pending", "pending confirmation"].includes(String(status).trim().toLowerCase());

const DELIVERY_PROGRESS_STAGES = [
  "Pending",
  "Preparing",
  "Ready for Delivery",
  "Out for Delivery",
  "Delivered",
];

function normalizeDeliveryStatus(status) {
  const normalized = String(status || "Pending").trim().toLowerCase();
  return DELIVERY_PROGRESS_STAGES.find((stage) => stage.toLowerCase() === normalized) || "Pending";
}

function getHistoryTimestamp(history, stage) {
  const entry = history.find(
    (item) => normalizeDeliveryStatus(item?.nextStatus) === stage && item?.changedAt,
  );
  if (!entry) return null;
  const timestamp = new Date(entry.changedAt);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp;
}

function DeliveryProgress({ order, history, loading, error, onRetry }) {
  const currentStatus = normalizeDeliveryStatus(order.deliveryStatus);
  const currentIndex = DELIVERY_PROGRESS_STAGES.indexOf(currentStatus);

  return (
    <section className="mt-4 rounded-xl border border-sky-400/20 bg-sky-400/5 p-4" aria-labelledby={`delivery-progress-${order.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`delivery-progress-${order.id}`} className="m-0 text-sm font-extrabold text-[#F5F5F5]">Delivery Progress</h3>
        <span className="rounded-full bg-sky-400/10 px-2.5 py-1 text-xs font-bold text-sky-200">Delivery Status: {currentStatus}</span>
      </div>
      {loading ? (
        <div className="mt-4 space-y-3" aria-busy="true" aria-label="Loading delivery progress">
          {DELIVERY_PROGRESS_STAGES.map((stage) => (
            <div key={stage} className="flex items-center gap-3">
              <Skeleton className="h-3 w-3 rounded-full" />
              <Skeleton className="h-3 w-32" />
              <Skeleton className="h-3 w-24" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="mt-3 rounded-lg border border-red-400/20 bg-red-400/5 p-3 text-sm text-red-200" role="alert">
          <p className="m-0">{error}</p>
          <button type="button" onClick={onRetry} className="mt-2 font-bold text-red-100 underline underline-offset-2">Try again</button>
        </div>
      ) : !history.length ? (
        <p className="mt-3 text-sm text-[#A1A1AA]">Delivery progress history is not available yet.</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {DELIVERY_PROGRESS_STAGES.map((stage, index) => {
            const timestamp = getHistoryTimestamp(history, stage);
            const isCurrent = index === currentIndex;
            const isCompleted = Boolean(timestamp) && index < currentIndex;
            const isUpcoming = !isCurrent && !isCompleted;
            return (
              <li key={stage} className="flex items-start gap-3">
                <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${isCurrent ? "border-sky-300 bg-sky-300 text-[#15151C]" : isCompleted ? "border-emerald-300 bg-emerald-300 text-[#15151C]" : "border-white/20 bg-transparent"}`} aria-hidden="true">
                  {(isCurrent || isCompleted) && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`m-0 text-sm font-bold ${isUpcoming ? "text-[#85858F]" : "text-[#F5F5F5]"}`}>
                    {stage}
                    {isCurrent && <span className="ml-2 text-xs font-semibold text-sky-200">Current</span>}
                  </p>
                  {timestamp && <p className="mt-0.5 text-xs text-[#A1A1AA]">{timestamp.toLocaleString()}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function MyOrder({ modal = false, onClose, orders: providedOrders, onOrdersChanged }) {
  const [orders, setOrders] = useState(providedOrders || readOrders);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancellationRemarks, setCancellationRemarks] = useState("");
  const [requestingCancellationOrderId, setRequestingCancellationOrderId] = useState(null);
  const [retryTarget, setRetryTarget] = useState(null);
  const [retryAttempt, setRetryAttempt] = useState(null);
  const [retryReference, setRetryReference] = useState("");
  const [retryProof, setRetryProof] = useState(null);
  const [retryingOrderId, setRetryingOrderId] = useState(null);
  const [gcashPaymentTarget, setGcashPaymentTarget] = useState(null);
  const [gcashPaymentKey, setGcashPaymentKey] = useState(null);
  const [gcashPaymentReference, setGcashPaymentReference] = useState("");
  const [gcashPaymentProof, setGcashPaymentProof] = useState(null);
  const [gcashPaymentProofPath, setGcashPaymentProofPath] = useState(null);
  const [submittingGcashOrderId, setSubmittingGcashOrderId] = useState(null);
  const [deliveryHistory, setDeliveryHistory] = useState({});
  const [deliveryHistoryLoading, setDeliveryHistoryLoading] = useState({});
  const [deliveryHistoryErrors, setDeliveryHistoryErrors] = useState({});
  const deliveryHistoryRequestIdsRef = useRef({});
  const deliveryHistoryMountedRef = useRef(true);

  useEffect(() => () => {
    deliveryHistoryMountedRef.current = false;
  }, []);

  const loadDeliveryHistory = useCallback(async (orderId) => {
    if (!orderId) return;
    const requestId = (deliveryHistoryRequestIdsRef.current[orderId] || 0) + 1;
    deliveryHistoryRequestIdsRef.current[orderId] = requestId;
    setDeliveryHistoryLoading((current) => ({ ...current, [orderId]: true }));
    setDeliveryHistoryErrors((current) => ({ ...current, [orderId]: "" }));
    try {
      const history = await loadCustomerDeliveryHistory(orderId);
      if (!deliveryHistoryMountedRef.current || deliveryHistoryRequestIdsRef.current[orderId] !== requestId) return;
      setDeliveryHistory((current) => ({ ...current, [orderId]: history }));
      setDeliveryHistoryErrors((current) => ({ ...current, [orderId]: "" }));
    } catch (error) {
      if (!deliveryHistoryMountedRef.current || deliveryHistoryRequestIdsRef.current[orderId] !== requestId) return;
      setDeliveryHistoryErrors((current) => ({
        ...current,
        [orderId]: error.message || "The delivery progress could not be loaded. Please try again.",
      }));
    } finally {
      if (deliveryHistoryMountedRef.current && deliveryHistoryRequestIdsRef.current[orderId] === requestId) {
        setDeliveryHistoryLoading((current) => ({ ...current, [orderId]: false }));
      }
    }
  }, []);

  useEffect(() => {
    orders
      .filter((order) => order.orderType === "Delivery" && order.orderId)
      .forEach((order) => {
        void loadDeliveryHistory(order.orderId);
      });
  }, [loadDeliveryHistory, orders]);

  useEffect(() => {
    let active = true;
    const syncOrders = async () => {
      const localOrders = providedOrders || readOrders();
      if (providedOrders) {
        setOrders(providedOrders);
        return;
      }
      try {
        const serverOrders = await loadCustomerOrders();
        if (!active) return;
        const serverIds = new Set(serverOrders.map((order) => String(order.orderId)));
        setOrders([
          ...serverOrders,
          ...localOrders.filter((order) => !order.orderId || !serverIds.has(String(order.orderId))),
        ]);
      } catch {
        if (active) setOrders(localOrders);
      }
    };
    syncOrders();
    window.addEventListener("storage", syncOrders);
    window.addEventListener(ORDERS_UPDATED_EVENT, syncOrders);
    window.addEventListener("focus", syncOrders);
    return () => {
      active = false;
      window.removeEventListener("storage", syncOrders);
      window.removeEventListener(ORDERS_UPDATED_EVENT, syncOrders);
      window.removeEventListener("focus", syncOrders);
    };
  }, [providedOrders]);

  const canCancel = (order) =>
    isCancellableStatus(getOrderStatus(order)) &&
    order.cancellationRequestStatus !== "Pending" &&
    (!String(order.source || "").startsWith("supabase") || Boolean(order.orderId));

  const canRetryGcashPayment = (order) =>
    Boolean(
      order.orderId &&
      String(order.source || "").startsWith("supabase") &&
      order.paymentMethod === "GCash" &&
      order.paymentStatus === "Rejected",
    );

  const openGcashRetry = (order) => {
    const attempt = getOrCreateGcashPaymentRetryAttempt(order.orderId);
    setRetryTarget(order);
    setRetryAttempt(attempt);
    setRetryReference("");
    setRetryProof(null);
  };

  const closeGcashRetry = (force = false) => {
    if (retryingOrderId && !force) return;
    setRetryTarget(null);
    setRetryAttempt(null);
    setRetryReference("");
    setRetryProof(null);
  };

  const handleRetryProof = (event) => {
    const file = event.target.files?.[0] || null;
    setRetryProof(file);
    if (file && retryAttempt) {
      setRetryAttempt({ ...retryAttempt, proofPath: null });
      setGcashPaymentRetryProofPath(retryAttempt, null);
    }
  };

  const retryGcashPayment = async () => {
    if (!retryTarget || retryingOrderId) return;
    if (!retryReference.trim()) {
      showError("Reference number required", "Enter your new GCash reference number.");
      return;
    }
    const attempt = retryAttempt || getOrCreateGcashPaymentRetryAttempt(retryTarget.orderId);
    if (!attempt) {
      showError("Retry unavailable", "This payment retry could not be initialized. Please try again.");
      return;
    }
    setRetryingOrderId(retryTarget.orderId);
    try {
      let proofPath = attempt.proofPath || null;
      if (retryProof) {
        proofPath = await uploadPaymentProof(retryProof);
        setGcashPaymentRetryProofPath(attempt, proofPath);
        setRetryAttempt({ ...attempt, proofPath });
      }
      if (!proofPath) {
        throw new Error("Upload a replacement GCash payment proof before retrying.");
      }
      await retryCustomerGcashPayment({
        orderId: retryTarget.orderId,
        idempotencyKey: attempt.key,
        referenceNumber: retryReference.trim(),
        paymentProofPath: proofPath,
      });
    } catch (error) {
      showError(
        "GCash retry failed",
        error instanceof Error ? error.message : "The GCash payment retry could not be submitted.",
      );
      return;
    }
    try {
      const serverOrders = await loadCustomerOrders();
      const currentOrders = readOrders();
      const serverIds = new Set(serverOrders.map((order) => String(order.orderId)));
      const mergedOrders = [
        ...serverOrders,
        ...currentOrders.filter((order) => !order.orderId || !serverIds.has(String(order.orderId))),
      ];
      setOrders(mergedOrders);
      onOrdersChanged?.(serverOrders);
      clearGcashPaymentRetryAttempt(attempt);
      closeGcashRetry(true);
      showSuccess("GCash retry submitted", "Your new payment proof is pending staff verification.");
    } catch {
      clearGcashPaymentRetryAttempt(attempt);
      closeGcashRetry(true);
      showSuccess("GCash retry submitted", "Your payment was submitted, but the order status could not be refreshed. Please reopen My Orders shortly.");
    } finally {
      setRetryingOrderId(null);
    }
  };

  const openGcashPayment = (order) => {
    setGcashPaymentTarget(order);
    setGcashPaymentKey(createGcashPaymentAttemptKey());
    setGcashPaymentReference("");
    setGcashPaymentProof(null);
    setGcashPaymentProofPath(null);
  };

  const closeGcashPayment = (force = false) => {
    if (submittingGcashOrderId && !force) return;
    setGcashPaymentTarget(null);
    setGcashPaymentKey(null);
    setGcashPaymentReference("");
    setGcashPaymentProof(null);
    setGcashPaymentProofPath(null);
  };

  const submitFirstGcashPayment = async () => {
    if (!gcashPaymentTarget || submittingGcashOrderId) return;
    if (!/^[A-Za-z0-9-]{6,40}$/.test(gcashPaymentReference.trim())) {
      showError("Reference number required", "Enter a valid GCash reference number.");
      return;
    }
    if (!gcashPaymentProof && !gcashPaymentProofPath) {
      showError("Payment proof required", "Upload your GCash payment proof before submitting.");
      return;
    }
    setSubmittingGcashOrderId(gcashPaymentTarget.orderId);
    try {
      let proofPath = gcashPaymentProofPath;
      if (gcashPaymentProof && !proofPath) {
        proofPath = await uploadPaymentProof(gcashPaymentProof);
        setGcashPaymentProofPath(proofPath);
      }
      await submitCustomerGcashPayment({
        orderId: gcashPaymentTarget.orderId,
        idempotencyKey: gcashPaymentKey,
        referenceNumber: gcashPaymentReference.trim(),
        paymentProofPath: proofPath,
      });
      const serverOrders = await loadCustomerOrders();
      const currentOrders = readOrders();
      const serverIds = new Set(serverOrders.map((order) => String(order.orderId)));
      const mergedOrders = [
        ...serverOrders,
        ...currentOrders.filter((order) => !order.orderId || !serverIds.has(String(order.orderId))),
      ];
      setOrders(mergedOrders);
      onOrdersChanged?.(serverOrders);
      closeGcashPayment(true);
      showSuccess("GCash payment submitted", "Your payment proof is pending staff verification.");
    } catch (error) {
      showError(
        "GCash payment failed",
        error instanceof Error ? error.message : "The GCash payment could not be submitted.",
      );
    } finally {
      setSubmittingGcashOrderId(null);
    }
  };

  const cancelOrder = async () => {
    if (!cancelTarget || requestingCancellationOrderId) return;
    const confirmation = await showConfirm({ title: "Request order cancellation?", text: "Your order will not be cancelled until an admin reviews and approves your request.", confirmText: "Send request", cancelText: "Keep order" });
    if (!confirmation.isConfirmed) return;
    const currentOrders = readOrders();
    const currentOrder = orders.find((order) => String(order.id) === String(cancelTarget.id));
    if (!currentOrder || !canCancel(currentOrder)) {
      setOrders(providedOrders || currentOrders);
      setCancelTarget(null);
      setCancellationRemarks("");
      showError("Order cannot be cancelled", "This order can no longer be cancelled.");
      return;
    }
    setRequestingCancellationOrderId(currentOrder.id);
    if (currentOrder.orderId) {
      try {
        await requestCustomerOrderCancellation(currentOrder.orderId, cancellationRemarks);
        const serverOrders = await loadCustomerOrders();
        const serverIds = new Set(serverOrders.map((order) => String(order.orderId)));
        const mergedOrders = [
          ...serverOrders,
          ...currentOrders.filter((order) => !order.orderId || !serverIds.has(String(order.orderId))),
        ];
        setOrders(mergedOrders);
        onOrdersChanged?.(serverOrders);
        setCancelTarget(null);
        setCancellationRemarks("");
        showSuccess("Cancellation request submitted", "An admin must approve the request before this order is cancelled.");
      } catch (error) {
        showError(
          "Cancellation request failed",
          error instanceof Error ? error.message : "The cancellation request could not be saved.",
        );
      } finally {
        setRequestingCancellationOrderId(null);
      }
      return;
    }
    const requestedAt = new Date().toISOString();
    const updatedOrders = currentOrders.map((order) => String(order.id) === String(currentOrder.id)
      ? {
          ...recordOrderStatus(order, "Cancellation Requested", {
            timestamp: requestedAt,
            changedBy:
              typeof currentOrder.customer === "string"
                ? currentOrder.customer
                : currentOrder.customer?.name || "Customer",
            remarks: cancellationRemarks,
          }),
          cancellationRequestStatus: "Pending",
          cancellationRequestedAt: requestedAt,
          cancellationPreviousStatus: getOrderStatus(currentOrder),
          cancellationDecisionAt: null,
        }
      : order);
    saveOrders(updatedOrders);
    setOrders(updatedOrders);
    setRequestingCancellationOrderId(null);
    setCancelTarget(null);
    setCancellationRemarks("");
    showSuccess("Cancellation request submitted", "An admin must approve the request before this order is cancelled.");
  };

  const cancelDialog = cancelTarget && (
    <div className="mobile-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" role="presentation">
      <section role="alertdialog" aria-modal="true" aria-labelledby="cancel-order-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-[#15151C] p-6 shadow-2xl shadow-black/40">
        <h2 id="cancel-order-title" className="text-xl font-extrabold text-[#F5F5F5]">Request Cancellation?</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#A1A1AA]">Your order will remain active unless an admin approves your cancellation request.</p>
        <label className="mt-4 block text-xs font-bold text-[#A1A1AA]">
          Remarks <span className="font-normal text-[#777781]">(optional)</span>
          <textarea
            value={cancellationRemarks}
            onChange={(event) => setCancellationRemarks(event.target.value)}
            rows="3"
            maxLength="500"
            className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60"
          />
        </label>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={() => { setCancelTarget(null); setCancellationRemarks(""); }} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-bold text-[#F5F5F5] transition hover:bg-[#22222B]">Keep Order</button>
          <button type="button" onClick={cancelOrder} disabled={Boolean(requestingCancellationOrderId)} className="rounded-xl bg-[#E63946] px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-[#C92D3A] disabled:cursor-not-allowed disabled:opacity-60">{requestingCancellationOrderId ? "Sending request…" : "Send Request"}</button>
        </div>
      </section>
    </div>
  );

  const retryDialog = retryTarget && (
    <div className="mobile-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-labelledby="retry-gcash-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-[#15151C] p-6 shadow-2xl shadow-black/40">
        <h2 id="retry-gcash-title" className="text-xl font-extrabold text-[#F5F5F5]">Retry GCash Payment</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#A1A1AA]">Your previous GCash attempt was rejected. Submit a new reference number and replacement proof for staff verification.</p>
        <label className="mt-4 block text-xs font-bold text-[#A1A1AA]">
          New GCash reference number
          <input
            value={retryReference}
            onChange={(event) => setRetryReference(event.target.value)}
            maxLength="40"
            className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60"
          />
        </label>
        <label className="mt-4 block text-xs font-bold text-[#A1A1AA]">
          Replacement payment proof
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleRetryProof}
            className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2 text-sm text-[#F5F5F5] file:mr-3 file:rounded-md file:border-0 file:bg-[#E63946] file:px-3 file:py-2 file:text-xs file:font-bold file:text-white"
          />
        </label>
        <p className="mt-2 text-xs text-[#777781]">
          {retryProof
            ? `Selected: ${retryProof.name}`
            : retryAttempt?.proofPath
              ? "A previously uploaded proof will be reused if this retry is resumed."
              : "JPEG, PNG, or WebP up to 5 MB."}
        </p>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={closeGcashRetry} disabled={Boolean(retryingOrderId)} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-bold text-[#F5F5F5] transition hover:bg-[#22222B] disabled:cursor-not-allowed disabled:opacity-60">Cancel</button>
          <button type="button" onClick={retryGcashPayment} disabled={Boolean(retryingOrderId)} className="rounded-xl bg-[#E63946] px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-[#C92D3A] disabled:cursor-not-allowed disabled:opacity-60">{retryingOrderId ? "Submitting…" : "Submit Retry"}</button>
        </div>
      </section>
    </div>
  );

  const gcashPaymentDialog = gcashPaymentTarget && (
    <div className="mobile-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-labelledby="gcash-payment-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-[#15151C] p-6 shadow-2xl shadow-black/40">
        <h2 id="gcash-payment-title" className="text-xl font-extrabold text-[#F5F5F5]">Submit GCash Payment</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#A1A1AA]">Your delivery fee is confirmed and your final total is {money(gcashPaymentTarget.total)}. Submit your reference number and proof for staff verification.</p>
        <label className="mt-4 block text-xs font-bold text-[#A1A1AA]">
          GCash reference number
          <input value={gcashPaymentReference} onChange={(event) => setGcashPaymentReference(event.target.value)} maxLength="40" className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none focus:border-[#E63946]/60" />
        </label>
        <label className="mt-4 block text-xs font-bold text-[#A1A1AA]">
          Payment proof
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { setGcashPaymentProof(event.target.files?.[0] || null); setGcashPaymentProofPath(null); }} className="mt-1 block w-full rounded-lg border border-white/10 bg-[#22222B] px-3 py-2 text-sm text-[#F5F5F5] file:mr-3 file:rounded-md file:border-0 file:bg-[#E63946] file:px-3 file:py-2 file:text-xs file:font-bold file:text-white" />
        </label>
        <p className="mt-2 text-xs text-[#777781]">{gcashPaymentProof ? `Selected: ${gcashPaymentProof.name}` : "JPEG, PNG, or WebP up to 5 MB."}</p>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" onClick={closeGcashPayment} disabled={Boolean(submittingGcashOrderId)} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-bold text-[#F5F5F5] transition hover:bg-[#22222B] disabled:cursor-not-allowed disabled:opacity-60">Cancel</button>
          <button type="button" onClick={submitFirstGcashPayment} disabled={Boolean(submittingGcashOrderId)} className="rounded-xl bg-[#E63946] px-4 py-2.5 text-sm font-extrabold text-white transition hover:bg-[#C92D3A] disabled:cursor-not-allowed disabled:opacity-60">{submittingGcashOrderId ? "Submitting…" : "Submit Payment"}</button>
        </div>
      </section>
    </div>
  );

  const orderContent = (
    <main className="mx-auto w-full max-w-4xl px-5 py-10">
        <div className="mb-8 text-center">
          <h1 className="text-3xl font-extrabold text-[#F5F5F5]">My Orders</h1>
          <p className="mt-2 text-[#A1A1AA]">Track and manage your food orders.</p>
        </div>

        {!orders.length ? (
          <section className="rounded-xl border border-white/10 bg-[#15151C] p-8 text-center shadow-lg shadow-black/20 sm:p-12">
            <h2 className="text-xl font-bold text-[#F5F5F5]">No orders yet</h2>
            <p className="mt-2 text-[#A1A1AA]">Your delicious order history will appear here.</p>
            <Link
              to="/customer"
              className="mt-6 inline-block rounded-lg bg-[#E63946] px-6 py-3 font-extrabold text-white transition hover:bg-[#C92D3A]"
            >
              Browse Menu
            </Link>
          </section>
        ) : (
          <div className="space-y-5">
            {orders.map((order) => {
              const orderDate = order.createdAt || order.date || order.id;
              const status = getOrderStatus(order);
              return (
                <article key={order.id} className="rounded-xl border border-white/10 bg-[#15151C] p-5 shadow-lg shadow-black/20 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
                    <div>
                      <h2 className="text-lg font-extrabold text-[#F5F5F5]">Order #{formatOrderId(order.id)}</h2>
                      <p className="mt-1 text-sm text-[#A1A1AA]">{new Date(orderDate).toLocaleString()}</p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <span className={`rounded-full px-3 py-1 text-sm font-bold ${statusStyles[status] || statusStyles.Pending}`}>Order Status: {status}</span>
                      {canCancel(order) && <button type="button" onClick={() => { setCancellationRemarks(""); setCancelTarget(order); }} disabled={requestingCancellationOrderId === order.id} className="rounded-lg border border-red-400/30 px-3 py-1.5 text-xs font-extrabold text-red-300 transition hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50">{requestingCancellationOrderId === order.id ? "Sending request…" : "Request Cancellation"}</button>}
                      {canRetryGcashPayment(order) && <button type="button" onClick={() => openGcashRetry(order)} disabled={retryingOrderId === order.orderId} className="rounded-lg border border-yellow-400/30 px-3 py-1.5 text-xs font-extrabold text-yellow-200 transition hover:bg-yellow-500/10 disabled:cursor-not-allowed disabled:opacity-50">Retry GCash Payment</button>}
                      {order.orderType === "Delivery" && order.deliveryFeeConfirmed === true && order.paymentStatus === "Unpaid" && order.orderId && <button type="button" onClick={() => openGcashPayment(order)} disabled={submittingGcashOrderId === order.orderId} className="rounded-lg border border-[#E63946]/40 px-3 py-1.5 text-xs font-extrabold text-[#FF929A] transition hover:bg-[#E63946]/10 disabled:cursor-not-allowed disabled:opacity-50">Submit GCash Payment</button>}
                    </div>
                  </div>
                  {status === "Cancellation Requested" && <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-200">Cancellation requested. Waiting for admin approval.</p>}
                  {order.cancellationRequestStatus === "Rejected" && <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-200">Your cancellation request was declined. The order remains active.</p>}
                  <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold">
                    <span className={`rounded-full px-3 py-1 ${paymentStyles[order.paymentStatus] || paymentStyles.Unpaid}`}>Payment: {order.paymentStatus || "Unpaid"}</span>
                    {order.paymentMethod && <span className="rounded-full bg-[#22222B] px-3 py-1 text-[#A1A1AA]">{order.paymentMethod}</span>}
                  </div>
                  {order.orderType === "Delivery" && order.deliveryAddress && (() => {
                    const deliveryAddress = getOrderHistoryDeliveryAddress(order.deliveryAddress);
                    const addressText = [deliveryAddress.houseNumber, deliveryAddress.street, deliveryAddress.subdivision, deliveryAddress.barangay, deliveryAddress.city, deliveryAddress.province, deliveryAddress.region, deliveryAddress.postalCode].filter(Boolean).join(", ") || deliveryAddress.formatted || "";
                    return <div className="mt-4 rounded-xl border border-[#E63946]/25 bg-[#E63946]/5 p-3 text-sm"><p className="font-extrabold text-[#F5F5F5]">Delivery address · {deliveryAddress.label || "Delivery"}</p><p className="mt-1 text-[#A1A1AA]">{addressText}</p>{deliveryAddress.landmark && <p className="mt-1 text-[#A1A1AA]">Landmark: {deliveryAddress.landmark}</p>}{order.deliveryFeeConfirmed === true ? <p className="mt-2 font-bold text-emerald-300">Delivery fee confirmed: {money(order.deliveryFee || 0)}</p> : <p className="mt-2 font-bold text-yellow-200">Delivery fee pending staff confirmation.</p>}</div>;
                  })()}
                  {order.orderType === "Delivery" && order.orderId && (
                    <DeliveryProgress
                      order={order}
                      history={deliveryHistory[order.orderId] || []}
                      loading={deliveryHistoryLoading[order.orderId] === true}
                      error={deliveryHistoryErrors[order.orderId]}
                      onRetry={() => void loadDeliveryHistory(order.orderId)}
                    />
                  )}
                  <div className="mt-4 space-y-3">
                    {(order.items || []).map((item) => (
                      <div key={item.id || item.name} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <div>
                          <p className="font-bold text-[#F5F5F5]">{item.name}</p>
                          {!!item.details?.length && <p className="text-[#A1A1AA]">{item.details.join(" • ")}</p>}
                          {item.notes && <p className="mt-1 italic text-[#D8A6AA]">Note: {item.notes}</p>}
                          <p className="text-[#A1A1AA]">Quantity: {item.quantity} × {money(item.finalUnitPrice ?? item.price)}</p>
                        </div>
                        <span className="font-heading font-bold text-[#E63946]">{money((item.finalUnitPrice ?? item.price) * item.quantity)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-5 flex justify-between border-t border-white/10 pt-4 text-lg font-extrabold text-[#F5F5F5]">
                     <span>{order.orderType === "Delivery" ? order.deliveryFeeConfirmed === true ? `Subtotal ${money(order.subtotal || 0)} + Delivery ${money(order.deliveryFee || 0)}` : `Subtotal ${money(order.subtotal || 0)} · Delivery fee pending` : "Total"}</span>
                    <span className="font-heading font-bold text-[#E63946]">{money(order.total)}</span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
    </main>
  );

  if (modal) {
    return (
      <div
        className="mobile-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="ordersTitle"
          className="h-[36rem] max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-white/10 bg-[#15151C] shadow-xl shadow-black/40"
        >
          <header className="flex items-center justify-between border-b border-white/10 bg-[#22222B] px-5 py-4">
            <h2
              id="ordersTitle"
              className="m-0 font-heading text-xl text-[#F5F5F5]"
            >
              My Orders
            </h2>
            <button
              type="button"
              aria-label="Close orders"
              onClick={onClose}
              className="rounded px-2 text-2xl leading-none text-[#A1A1AA] hover:text-[#E63946]"
            >
              &times;
            </button>
          </header>
          {orderContent}
          {cancelDialog}
          {retryDialog}
          {gcashPaymentDialog}
        </section>
      </div>
    );
  }

  return (
    <div className="min-h-screen text-[#F5F5F5]">
      <CustomerNavbar />
      {orderContent}
      {cancelDialog}
      {retryDialog}
      {gcashPaymentDialog}
    </div>
  );
}

export default MyOrder;
