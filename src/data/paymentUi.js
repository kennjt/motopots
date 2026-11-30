const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getPaymentId(order) {
  const paymentId = typeof order?.paymentId === "string" ? order.paymentId.trim() : "";
  return uuidPattern.test(paymentId) ? paymentId : null;
}

export function isCashPaymentSaving(savingCashPayment, order) {
  if (!savingCashPayment) return false;
  const paymentId = getPaymentId(order);
  return savingCashPayment === order?.orderId || (paymentId !== null && savingCashPayment === paymentId);
}
