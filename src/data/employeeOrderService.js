import { supabase } from "../utils/supabase";

export async function loadEmployeeOrders() {
  const { data, error } = await supabase.functions.invoke("employee-order-management", {
    body: { action: "list_orders" },
  });
  if (error || !data?.success || !Array.isArray(data.orders)) {
    throw new Error("Orders could not be loaded. Please try again.");
  }
  return data.orders;
}

export async function setOrderDeliveryFee(orderId, deliveryFee) {
  const numericFee = Number(deliveryFee);
  if (!orderId || !Number.isFinite(numericFee) || numericFee < 0) {
    throw new Error("Enter a valid nonnegative delivery fee.");
  }
  const { data, error } = await supabase.functions.invoke("employee-order-management", {
    body: { action: "set_delivery_fee", orderId, deliveryFee: numericFee },
  });
  if (error) throw new Error("The delivery fee could not be saved. Please try again.");
  if (!data?.success || !data.order) throw new Error(data?.error || "The delivery fee could not be saved.");
  return data.order;
}

export async function setEmployeeOrderStatus(orderId, status) {
  if (!orderId || typeof status !== "string" || !status.trim()) {
    throw new Error("A valid order status is required.");
  }
  const { data, error } = await supabase.functions.invoke("employee-order-management", {
    body: { action: "set_order_status", orderId, status: status.trim() },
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
  const { data, error } = await supabase.functions.invoke("employee-order-management", {
    body: { action: "resolve_cancellation", orderId, decision, remarks },
  });
  if (error) throw new Error("The cancellation decision could not be saved. Please try again.");
  if (!data?.success || !data.order) {
    throw new Error(data?.error || "The cancellation decision could not be saved.");
  }
  return data.order;
}
