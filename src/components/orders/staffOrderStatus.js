export function getStaffOrderStatusValue(order) {
  if (order?.orderType === "Delivery") return order.deliveryStatus || "Pending";
  return order?.orderStatus || order?.status || "Pending";
}

export function getStaffOrderStatusLabel(order) {
  return order?.orderType === "Delivery" ? "Delivery Status" : "Order Status";
}
