import { describe, expect, it } from "vitest";
import { getOrderHistoryDeliveryAddress } from "./orderHistoryAddress";

const completeDetails = {
  label: "Home",
  houseNumber: "12",
  street: "Main Street",
  subdivision: "Green Village",
  landmark: "Near the plaza",
  barangay: "Aldezar",
  barangayCode: "0501734001",
  city: "Sipocot",
  cityCode: "0501734000",
  province: "Camarines Sur",
  provinceCode: "051700000",
  region: "Region V (Bicol Region)",
  regionCode: "050000000",
  postalCode: "4408",
};

const makeOrderAddress = (overrides = {}) => ({
  label: "Delivery",
  formatted: "12, Main Street, Aldezar, Sipocot",
  street: "12, Main Street, Aldezar, Sipocot",
  ...overrides,
});

describe("customer order-history delivery address", () => {
  it("prefers a complete structured address snapshot", () => {
    const result = getOrderHistoryDeliveryAddress(makeOrderAddress({ addressDetails: completeDetails }));

    expect(result).toMatchObject(completeDetails);
    expect(result.formatted).toBe("12, Main Street, Aldezar, Sipocot");
  });

  it("supports legacy orders with a null structured snapshot", () => {
    const address = makeOrderAddress({ addressDetails: null });

    expect(getOrderHistoryDeliveryAddress(address)).toBe(address);
  });

  it("supports snapshots without optional fields", () => {
    const requiredDetails = { ...completeDetails };
    delete requiredDetails.subdivision;
    delete requiredDetails.landmark;
    delete requiredDetails.postalCode;
    const result = getOrderHistoryDeliveryAddress(makeOrderAddress({ addressDetails: requiredDetails }));

    expect(result).toMatchObject(requiredDetails);
    expect(result.subdivision).toBeUndefined();
    expect(result.landmark).toBeUndefined();
    expect(result.postalCode).toBeUndefined();
  });

  it("supports legacy orders without an addressDetails property", () => {
    const address = makeOrderAddress();

    expect(getOrderHistoryDeliveryAddress(address)).toBe(address);
  });

  it("uses the formatted address when no flattened components exist", () => {
    const address = { label: "Delivery", formatted: "Legacy formatted address" };
    const result = getOrderHistoryDeliveryAddress(address);

    expect([result.houseNumber, result.street, result.barangay].filter(Boolean)).toHaveLength(0);
    expect(result.formatted).toBe("Legacy formatted address");
  });

  it("does not alter unrelated order-history data", () => {
    const order = {
      paymentStatus: "Paid",
      deliveryStatus: "Delivered",
      paymentHistory: [{ paymentStatus: "Paid" }],
      deliveryAddress: makeOrderAddress({ addressDetails: completeDetails }),
    };

    const address = getOrderHistoryDeliveryAddress(order.deliveryAddress);

    expect(order.paymentStatus).toBe("Paid");
    expect(order.deliveryStatus).toBe("Delivered");
    expect(order.paymentHistory).toEqual([{ paymentStatus: "Paid" }]);
    expect(address.addressDetails).toEqual(completeDetails);
  });
});
