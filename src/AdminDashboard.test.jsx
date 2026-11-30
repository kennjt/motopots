import { describe, expect, it } from "vitest";
import { isCashPaymentSaving } from "./data/paymentUi";

describe("Mark as Paid loading state", () => {
  it("does not treat null payment state and missing payment ID as saving", () => {
    expect(isCashPaymentSaving(null, {
      orderId: "11111111-1111-4111-8111-111111111111",
    })).toBe(false);
  });

  it("recognizes an active order or payment ID save", () => {
    const order = {
      orderId: "11111111-1111-4111-8111-111111111111",
      paymentId: "22222222-2222-4222-8222-222222222222",
    };

    expect(isCashPaymentSaving(order.orderId, order)).toBe(true);
    expect(isCashPaymentSaving(order.paymentId, order)).toBe(true);
    expect(isCashPaymentSaving(null, order)).toBe(false);
  });
});
