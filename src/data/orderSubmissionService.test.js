import { beforeEach, describe, expect, it, vi } from "vitest";

const { customerSupabaseMock } = vi.hoisted(() => ({
  customerSupabaseMock: {
    functions: {
      invoke: vi.fn(),
    },
  },
}));

vi.mock("../utils/customerSupabase", () => ({ customerSupabase: customerSupabaseMock }));

const orderId = "11111111-1111-4111-8111-111111111111";
const history = [
  {
    deliveryStatusHistoryId: "22222222-2222-4222-8222-222222222222",
    previousStatus: null,
    nextStatus: "Pending",
    changedAt: "2026-11-30T08:00:00.000Z",
  },
  {
    deliveryStatusHistoryId: "33333333-3333-4333-8333-333333333333",
    previousStatus: "Pending",
    nextStatus: "Preparing",
    changedAt: "2026-11-30T08:15:00.000Z",
  },
];

const importService = async () => {
  vi.resetModules();
  return import("./orderSubmissionService.js");
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe("customer delivery progress history", () => {
  it("returns all database history rows in the response order", async () => {
    customerSupabaseMock.functions.invoke.mockResolvedValueOnce({
      data: { success: true, history },
      error: null,
    });

    const { loadCustomerDeliveryHistory } = await importService();

    await expect(loadCustomerDeliveryHistory(orderId)).resolves.toEqual(history);
    expect(customerSupabaseMock.functions.invoke).toHaveBeenCalledWith(
      "customer-order-submission",
      { body: { action: "list_delivery_history", orderId } },
    );
  });

  it("preserves an empty history response", async () => {
    customerSupabaseMock.functions.invoke.mockResolvedValueOnce({
      data: { success: true, history: [] },
      error: null,
    });

    const { loadCustomerDeliveryHistory } = await importService();

    await expect(loadCustomerDeliveryHistory(orderId)).resolves.toEqual([]);
  });

  it("rejects malformed order IDs without invoking the Edge Function", async () => {
    const { loadCustomerDeliveryHistory } = await importService();

    await expect(loadCustomerDeliveryHistory("not-an-order-id")).rejects.toThrow(
      "A valid order ID is required.",
    );
    expect(customerSupabaseMock.functions.invoke).not.toHaveBeenCalled();
  });

  it("surfaces a backend retrieval error", async () => {
    customerSupabaseMock.functions.invoke.mockResolvedValueOnce({
      data: { success: false, error: "The delivery order could not be found." },
      error: { context: { status: 400 } },
    });

    const { loadCustomerDeliveryHistory } = await importService();

    await expect(loadCustomerDeliveryHistory(orderId)).rejects.toThrow(
      "The delivery order could not be found.",
    );
  });

  it("rejects a successful response with malformed history without exposing it as loaded", async () => {
    customerSupabaseMock.functions.invoke.mockResolvedValueOnce({
      data: { success: true, history: null },
      error: null,
    });

    const { loadCustomerDeliveryHistory } = await importService();

    await expect(loadCustomerDeliveryHistory(orderId)).rejects.toThrow(
      "The delivery progress could not be loaded. Please try again.",
    );
  });
});
