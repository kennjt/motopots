import { supabase } from "../utils/supabase";

let refreshSessionPromise;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const DELIVERY_STATUS_TRANSITIONS = Object.freeze({
  Pending: "Preparing",
  Preparing: "Ready for Delivery",
  "Ready for Delivery": "Out for Delivery",
  "Out for Delivery": "Delivered",
  Delivered: null,
});

export function getNextDeliveryStatus(status) {
  return DELIVERY_STATUS_TRANSITIONS[status] || null;
}

export function getNextEmployeeDeliveryStatus(order) {
  if (order?.orderType !== "Delivery") return null;
  return getNextDeliveryStatus(order.deliveryStatus || "Pending");
}

const getFunctionStatus = (result) => result?.response?.status || result?.error?.context?.status;

const refreshEmployeeSession = async () => {
  if (!refreshSessionPromise) {
    refreshSessionPromise = supabase.auth.refreshSession().finally(() => {
      refreshSessionPromise = undefined;
    });
  }
  return refreshSessionPromise;
};

const endExpiredEmployeeSession = async (cause) => {
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // The local auth listener still handles the session when sign-out succeeds.
  }
  const error = new Error("Your session has expired. Please sign in again.", { cause });
  error.code = "EMPLOYEE_SESSION_EXPIRED";
  throw error;
};

const invokeEmployeeOrderManagement = async (body) => {
  let result = await supabase.functions.invoke("employee-order-management", { body });
  if (getFunctionStatus(result) !== 401) return result;

  const originalError = result.error;
  let refreshResult;
  try {
    refreshResult = await refreshEmployeeSession();
  } catch (refreshError) {
    await endExpiredEmployeeSession(originalError || refreshError);
  }
  const { data: sessionData, error: refreshError } = refreshResult;
  if (refreshError || !sessionData?.session?.access_token || !sessionData.session.user?.id) {
    await endExpiredEmployeeSession(originalError || refreshError);
  }

  result = await supabase.functions.invoke("employee-order-management", { body });
  if (getFunctionStatus(result) === 401) {
    await endExpiredEmployeeSession(result.error || originalError);
  }
  return result;
};

export async function loadEmployeeOrders() {
  const { data, error } = await invokeEmployeeOrderManagement({ action: "list_orders" });
  if (error || !data?.success || !Array.isArray(data.orders)) {
    throw new Error("Orders could not be loaded. Please try again.");
  }
  return data.orders;
}

export async function loadEmployeePaymentReviews() {
  const { data, error } = await invokeEmployeeOrderManagement({ action: "list_payment_reviews" });
  if (error || !data?.success || !Array.isArray(data.reviews)) {
    throw new Error("Payment reviews could not be loaded. Please try again.");
  }
  return data.reviews;
}

export async function loadEmployeePaymentHistory(orderId) {
  if (typeof orderId !== "string" || !uuidPattern.test(orderId)) {
    throw new Error("A valid order ID is required.");
  }
  const { data, error } = await invokeEmployeeOrderManagement({
    action: "list_payment_history",
    orderId,
  });
  if (error || !data?.success || !Array.isArray(data.payments)) {
    throw new Error(data?.error || "Payment history could not be loaded. Please try again.");
  }
  return data.payments;
}

export async function getEmployeePaymentProofUrl(orderId, paymentId) {
  if (!orderId || !paymentId) throw new Error("A valid payment is required.");
  const { data, error } = await invokeEmployeeOrderManagement({
    action: "get_payment_proof_url",
    orderId,
    paymentId,
  });
  if (error || !data?.success || typeof data.url !== "string") {
    throw new Error(data?.error || "The payment proof could not be opened. Please try again.");
  }
  return data.url;
}

export async function resolveEmployeeGcashPayment(orderId, paymentId, decision) {
  if (!orderId || !paymentId || !["approve", "reject"].includes(decision)) {
    throw new Error("A valid payment decision is required.");
  }
  const { data, error } = await invokeEmployeeOrderManagement({
    action: "resolve_gcash_payment",
    orderId,
    paymentId,
    decision,
  });
  if (error) throw new Error("The payment decision could not be saved. Please try again.");
  if (!data?.success || !data.payment) {
    throw new Error(data?.error || "The payment decision could not be saved.");
  }
  return data.payment;
}

export async function markEmployeeCashPaymentPaid(orderId, paymentId) {
  if (!orderId || !paymentId) throw new Error("A valid Cash payment is required.");
  const { data, error } = await invokeEmployeeOrderManagement({
    action: "mark_cash_payment_paid",
    orderId,
    paymentId,
  });
  if (error) throw new Error("The Cash payment could not be confirmed. Please try again.");
  if (!data?.success || !data.payment) {
    throw new Error(data?.error || "The Cash payment could not be confirmed.");
  }
  return data.payment;
}

export async function setOrderDeliveryFee(orderId, deliveryFee) {
  const numericFee = Number(deliveryFee);
  if (!orderId || !Number.isFinite(numericFee) || numericFee < 0) {
    throw new Error("Enter a valid nonnegative delivery fee.");
  }
  const { data, error } = await invokeEmployeeOrderManagement({
    action: "set_delivery_fee",
    orderId,
    deliveryFee: numericFee,
  });
  if (error) throw new Error("The delivery fee could not be saved. Please try again.");
  if (!data?.success || !data.order) throw new Error(data?.error || "The delivery fee could not be saved.");
  return data.order;
}

export async function setEmployeeDeliveryStatus(orderId, deliveryStatus) {
  if (typeof orderId !== "string" || !uuidPattern.test(orderId)) {
    throw new Error("A valid order ID is required.");
  }
  if (typeof deliveryStatus !== "string" || !Object.prototype.hasOwnProperty.call(DELIVERY_STATUS_TRANSITIONS, deliveryStatus)) {
    throw new Error("A valid delivery status is required.");
  }
  const { data, error } = await invokeEmployeeOrderManagement({
    action: "set_delivery_status",
    orderId,
    deliveryStatus,
  });
  if (error) throw new Error(data?.error || "The delivery status could not be saved. Please try again.");
  if (!data?.success || !data.delivery) {
    throw new Error(data?.error || "The delivery status could not be saved.");
  }
  return data.delivery;
}

export async function setEmployeeOrderStatus(orderId, status) {
  if (!orderId || typeof status !== "string" || !status.trim()) {
    throw new Error("A valid order status is required.");
  }
  const { data, error } = await invokeEmployeeOrderManagement({
    action: "set_order_status",
    orderId,
    status: status.trim(),
  });
  if (error) throw new Error("The order status could not be saved. Please try again.");
  if (!data?.success || !data.order) {
    throw new Error(data?.error || "The order status could not be saved.");
  }
  return data.order;
}

export async function resolveEmployeeCancellation(orderId, decision, remarks = "") {
  if (!orderId || !["approve", "reject"].includes(decision)) {
    throw new Error("A valid cancellation decision is required.");
  }
  const { data, error } = await invokeEmployeeOrderManagement({
    action: "resolve_cancellation",
    orderId,
    decision,
    remarks,
  });
  if (error) throw new Error("The cancellation decision could not be saved. Please try again.");
  if (!data?.success || !data.order) {
    throw new Error(data?.error || "The cancellation decision could not be saved.");
  }
  return data.order;
}
