import { describe, expect, it } from "vitest";
import {
  getStaffOrderStatusLabel,
  getStaffOrderStatusValue,
} from "./staffOrderStatus.js";

describe("staff order status display", () => {
  it.each([
    ["Pending", "Pending"],
    ["Preparing", "Preparing"],
    ["Ready for Delivery", "Ready for Delivery"],
    ["Out for Delivery", "Out for Delivery"],
    ["Delivered", "Delivered"],
  ])("uses the delivery status field for delivery orders (%s)", (status, expected) => {
    const order = {
      orderType: "Delivery",
      orderStatus: "Pending",
      deliveryStatus: status,
    };

    expect(getStaffOrderStatusValue(order)).toBe(expected);
    expect(getStaffOrderStatusLabel(order)).toBe("Delivery Status");
  });

  it.each([
    "Pending",
    "Preparing",
    "Ready for Pickup",
    "Completed",
    "Cancelled",
  ])("uses the database order status field for pickup orders (%s)", (status) => {
    const order = {
      orderType: "Pickup",
      orderStatus: status,
      status: "Pending",
      deliveryStatus: "Delivered",
    };

    expect(getStaffOrderStatusValue(order)).toBe(status);
    expect(getStaffOrderStatusLabel(order)).toBe("Order Status");
  });
});
