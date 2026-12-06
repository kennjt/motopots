import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  beginPaymentHistoryLoad,
  completePaymentHistoryLoad,
  createPaymentHistoryState,
  failPaymentHistoryLoad,
  invalidatePaymentHistory,
} from "./paymentHistoryState.js";

const { supabaseMock } = vi.hoisted(() => ({
  supabaseMock: {
    auth: {
      refreshSession: vi.fn(),
      signOut: vi.fn(),
    },
    functions: {
      invoke: vi.fn(),
    },
  },
}));

vi.mock("../utils/supabase", () => ({ supabase: supabaseMock }));

const session = {
  access_token: "mock-access-token",
  user: { id: "mock-user-id" },
};
const orders = [{ orderId: "order-1", status: "Pending" }];

const response = (status, data = null, error = null) => ({
  data,
  error,
  response: { status },
});

const unauthorized = () => response(401, null, {
  name: "FunctionsHttpError",
  context: { status: 401 },
});

const unauthorizedByResponseOnly = () => response(401);

const unauthorizedByContextOnly = () => ({
  data: null,
  error: {
    name: "FunctionsHttpError",
    context: { status: 401 },
  },
});

const importService = async () => {
  vi.resetModules();
  return import("./employeeOrderService.js");
};

beforeEach(() => {
  vi.resetAllMocks();
  supabaseMock.auth.refreshSession.mockResolvedValue({ data: { session }, error: null });
  supabaseMock.auth.signOut.mockResolvedValue({ error: null });
});

describe("employee order session recovery", () => {
  it("refreshes once and retries a 401 successfully", async () => {
    supabaseMock.functions.invoke
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(response(200, { success: true, orders }));

    const { loadEmployeeOrders } = await importService();

    await expect(loadEmployeeOrders()).resolves.toEqual(orders);
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(2);
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.signOut).not.toHaveBeenCalled();
  });

  it("signs out without retrying when refresh fails", async () => {
    const refreshError = new Error("refresh failed");
    supabaseMock.functions.invoke.mockResolvedValueOnce(unauthorized());
    supabaseMock.auth.refreshSession.mockResolvedValueOnce({
      data: { session: null },
      error: refreshError,
    });

    const { loadEmployeeOrders } = await importService();

    await expect(loadEmployeeOrders()).rejects.toMatchObject({
      code: "EMPLOYEE_SESSION_EXPIRED",
    });
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(supabaseMock.auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("signs out after one retry still returns 401", async () => {
    supabaseMock.functions.invoke
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(unauthorized());

    const { loadEmployeeOrders } = await importService();

    await expect(loadEmployeeOrders()).rejects.toMatchObject({
      code: "EMPLOYEE_SESSION_EXPIRED",
    });
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(2);
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(supabaseMock.auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("detects 401 from response.status without an error context", async () => {
    supabaseMock.functions.invoke
      .mockResolvedValueOnce(unauthorizedByResponseOnly())
      .mockResolvedValueOnce(response(200, { success: true, orders }));

    const { loadEmployeeOrders } = await importService();

    await expect(loadEmployeeOrders()).resolves.toEqual(orders);
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(2);
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.signOut).not.toHaveBeenCalled();
  });

  it("detects 401 from error.context.status without a response", async () => {
    supabaseMock.functions.invoke
      .mockResolvedValueOnce(unauthorizedByContextOnly())
      .mockResolvedValueOnce(response(200, { success: true, orders }));

    const { loadEmployeeOrders } = await importService();

    await expect(loadEmployeeOrders()).resolves.toEqual(orders);
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(2);
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.signOut).not.toHaveBeenCalled();
  });

  it.each([403, 500])("does not refresh or retry a %s response", async (status) => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(status, null, {
      name: "FunctionsHttpError",
      context: { status },
    }));

    const { loadEmployeeOrders } = await importService();

    await expect(loadEmployeeOrders()).rejects.toThrow("Orders could not be loaded");
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.refreshSession).not.toHaveBeenCalled();
    expect(supabaseMock.auth.signOut).not.toHaveBeenCalled();
  });

  it("does not treat a network error as session expiry", async () => {
    const networkError = new Error("network unavailable");
    supabaseMock.functions.invoke.mockRejectedValueOnce(networkError);

    const { loadEmployeeOrders } = await importService();

    await expect(loadEmployeeOrders()).rejects.toBe(networkError);
    expect(supabaseMock.auth.refreshSession).not.toHaveBeenCalled();
    expect(supabaseMock.auth.signOut).not.toHaveBeenCalled();
  });

  it("shares one refresh across concurrent 401 responses", async () => {
    let resolveRefresh;
    supabaseMock.auth.refreshSession.mockReturnValueOnce(new Promise((resolve) => {
      resolveRefresh = resolve;
    }));
    supabaseMock.functions.invoke
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValue(response(200, { success: true, orders }));

    const { loadEmployeeOrders } = await importService();
    const firstOrderRequest = loadEmployeeOrders();
    const secondOrderRequest = loadEmployeeOrders();

    await vi.waitFor(() => {
      expect(supabaseMock.auth.refreshSession).toHaveBeenCalledTimes(1);
    });
    resolveRefresh({ data: { session }, error: null });

    await expect(Promise.all([firstOrderRequest, secondOrderRequest])).resolves.toEqual([orders, orders]);
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(4);
    expect(supabaseMock.auth.refreshSession).toHaveBeenCalledTimes(1);
    expect(supabaseMock.auth.signOut).not.toHaveBeenCalled();
  });
});

describe("employee order status updates", () => {
  const orderId = "11111111-1111-4111-8111-111111111111";

  it("allows completion only from the backend-approved prior statuses", async () => {
    const { getNextEmployeeOrderStatuses } = await importService();

    expect(getNextEmployeeOrderStatuses("Preparing")).toContain("Completed");
    expect(getNextEmployeeOrderStatuses("Ready for Pickup")).toEqual(["Completed"]);
    expect(getNextEmployeeOrderStatuses("Pending")).not.toContain("Completed");
    expect(getNextEmployeeOrderStatuses("Pending Confirmation")).not.toContain("Completed");
  });

  it("submits a Completed status and returns the saved order", async () => {
    const order = {
      orderId,
      orderStatus: "Completed",
      completedAt: "2026-12-05T12:00:00.000Z",
    };
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      order,
    }));

    const { setEmployeeOrderStatus } = await importService();

    await expect(setEmployeeOrderStatus(orderId, "Completed")).resolves.toEqual(order);
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith(
      "employee-order-management",
      { body: { action: "set_order_status", orderId, status: "Completed" } },
    );
  });

  it("rejects a successful RPC response that does not confirm the requested status", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      order: { orderId, orderStatus: "Preparing" },
    }));

    const { setEmployeeOrderStatus } = await importService();

    await expect(setEmployeeOrderStatus(orderId, "Completed")).rejects.toThrow(
      "The order status could not be confirmed as saved.",
    );
  });

  it("surfaces and logs the safe backend reason for a failed Completed update", async () => {
    const reason = "That order status transition is not allowed.";
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(400, null, {
      code: "HTTP_400",
      message: "Edge Function returned a non-2xx status code",
      context: new Response(JSON.stringify({ error: reason }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const { setEmployeeOrderStatus } = await importService();

    await expect(setEmployeeOrderStatus(orderId, "Completed")).rejects.toThrow(reason);
    if (import.meta.env.DEV) {
      expect(log).toHaveBeenCalledWith("Employee order status update failed", expect.objectContaining({
        status: 400,
        responseMessage: reason,
      }));
    }
    log.mockRestore();
  });
});

describe("employee payment history", () => {
  const orderId = "11111111-1111-4111-8111-111111111111";
  const paymentHistory = [
    {
      paymentId: "22222222-2222-4222-8222-222222222222",
      paymentMethod: "GCash",
      paymentStatus: "Rejected",
      paymentReference: "GCASH-OLD",
      amount: 250,
      createdAt: "2026-01-01T10:00:00.000Z",
    },
    {
      paymentId: "33333333-3333-4333-8333-333333333333",
      paymentMethod: "GCash",
      paymentStatus: "Pending Verification",
      paymentReference: "GCASH-RETRY",
      amount: 250,
      createdAt: "2026-01-01T11:00:00.000Z",
    },
  ];

  it("retrieves multiple payment attempts for one order", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      payments: paymentHistory,
    }));

    const { loadEmployeePaymentHistory } = await importService();

    await expect(loadEmployeePaymentHistory(orderId)).resolves.toEqual(paymentHistory);
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith(
      "employee-order-management",
      { body: { action: "list_payment_history", orderId } },
    );
  });

  it("returns rejected and subsequent retry records unchanged", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      payments: paymentHistory,
    }));

    const { loadEmployeePaymentHistory } = await importService();
    const result = await loadEmployeePaymentHistory(orderId);

    expect(result.map((payment) => payment.paymentStatus)).toEqual([
      "Rejected",
      "Pending Verification",
    ]);
    expect(result[0].paymentId).not.toBe(result[1].paymentId);
  });

  it("preserves chronological payment ordering from the backend", async () => {
    const chronological = [paymentHistory[0], paymentHistory[1]];
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      payments: chronological,
    }));

    const { loadEmployeePaymentHistory } = await importService();

    await expect(loadEmployeePaymentHistory(orderId)).resolves.toEqual(chronological);
  });

  it("handles an empty payment history", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      payments: [],
    }));

    const { loadEmployeePaymentHistory } = await importService();

    await expect(loadEmployeePaymentHistory(orderId)).resolves.toEqual([]);
  });

  it("preserves an unauthorized payment-history error", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(400, null, {
      context: { status: 400 },
      message: "You are not authorized to view payment history.",
    }));

    const { loadEmployeePaymentHistory } = await importService();

    await expect(loadEmployeePaymentHistory(orderId)).rejects.toThrow(
      "Payment history could not be loaded",
    );
    expect(supabaseMock.auth.refreshSession).not.toHaveBeenCalled();
  });

  it("handles a backend payment-history retrieval error", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(400, {
      error: "The order could not be found.",
    }, { context: { status: 400 } }));

    const { loadEmployeePaymentHistory } = await importService();

    await expect(loadEmployeePaymentHistory(orderId)).rejects.toThrow(
      "The order could not be found.",
    );
  });

  it("keeps the existing latest-payment summary response compatible", async () => {
    const order = {
      orderId,
      paymentId: paymentHistory[1].paymentId,
      paymentMethod: paymentHistory[1].paymentMethod,
      paymentStatus: paymentHistory[1].paymentStatus,
    };
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      orders: [order],
    }));

    const { loadEmployeeOrders } = await importService();

    await expect(loadEmployeeOrders()).resolves.toEqual([order]);
  });

  it.each([
    ["approval", "Paid"],
    ["rejection", "Rejected"],
    ["cash confirmation", "Paid"],
  ])("invalidates history after payment %s", async (_action, status) => {
    const current = completePaymentHistoryLoad(
      createPaymentHistoryState(),
      orderId,
      [{ paymentId: "old-payment", paymentStatus: status }],
    );

    expect(invalidatePaymentHistory(current, orderId).entries[orderId]).toMatchObject({
      payments: [{ paymentId: "old-payment", paymentStatus: status }],
      stale: true,
    });
  });

  it("tracks two payment-history loads independently", () => {
    const secondOrderId = "44444444-4444-4444-8444-444444444444";
    let state = createPaymentHistoryState();
    state = beginPaymentHistoryLoad(state, orderId);
    state = beginPaymentHistoryLoad(state, secondOrderId);
    state = completePaymentHistoryLoad(state, orderId, paymentHistory);

    expect(state.loading[orderId]).toBeUndefined();
    expect(state.loading[secondOrderId]).toBe(true);
    expect(state.entries[orderId].payments).toEqual(paymentHistory);
  });

  it("tracks an initial load without a cached entry", () => {
    const state = beginPaymentHistoryLoad(createPaymentHistoryState(), orderId, "initial");

    expect(state.entries[orderId]).toBeUndefined();
    expect(state.loading[orderId]).toBe(true);
    expect(state.requestIds[orderId]).toBe("initial");
  });

  it("keeps cached payments visible while a refresh is pending", () => {
    let state = beginPaymentHistoryLoad(createPaymentHistoryState(), orderId, "initial");
    state = completePaymentHistoryLoad(state, orderId, paymentHistory, "initial");
    state = beginPaymentHistoryLoad(state, orderId, "refresh");

    expect(state.entries[orderId].payments).toEqual(paymentHistory);
    expect(state.loading[orderId]).toBe(true);
  });

  it("replaces cached payments only after the current refresh succeeds", () => {
    let state = beginPaymentHistoryLoad(createPaymentHistoryState(), orderId, "initial");
    state = completePaymentHistoryLoad(state, orderId, paymentHistory, "initial");
    state = beginPaymentHistoryLoad(state, orderId, "refresh");
    const updatedPayments = [
      { ...paymentHistory[1], paymentStatus: "Paid" },
    ];
    state = completePaymentHistoryLoad(state, orderId, updatedPayments, "refresh");

    expect(state.entries[orderId].payments).toEqual(updatedPayments);
    expect(state.loading[orderId]).toBeUndefined();
  });

  it("preserves cached payments when a refresh fails", () => {
    let state = beginPaymentHistoryLoad(createPaymentHistoryState(), orderId, "initial");
    state = completePaymentHistoryLoad(state, orderId, paymentHistory, "initial");
    state = beginPaymentHistoryLoad(state, orderId, "refresh");
    state = failPaymentHistoryLoad(state, orderId, "Refresh failed", "refresh");

    expect(state.entries[orderId].payments).toEqual(paymentHistory);
    expect(state.entries[orderId].error).toBe("Refresh failed");
    expect(state.loading[orderId]).toBeUndefined();
  });

  it("ignores a stale response from an older request for the same order", () => {
    let state = beginPaymentHistoryLoad(createPaymentHistoryState(), orderId, "first");
    state = beginPaymentHistoryLoad(state, orderId, "second");
    state = completePaymentHistoryLoad(state, orderId, [paymentHistory[0]], "second");
    const afterStaleResponse = completePaymentHistoryLoad(
      state,
      orderId,
      paymentHistory,
      "first",
    );

    expect(afterStaleResponse).toBe(state);
    expect(afterStaleResponse.entries[orderId].payments).toEqual([paymentHistory[0]]);
  });

  it("keeps one failed history request separate from another loading request", () => {
    const secondOrderId = "44444444-4444-4444-8444-444444444444";
    let state = createPaymentHistoryState();
    state = beginPaymentHistoryLoad(state, orderId);
    state = beginPaymentHistoryLoad(state, secondOrderId);
    state = failPaymentHistoryLoad(state, orderId, "history failed");

    expect(state.entries[orderId].error).toBe("history failed");
    expect(state.loading[secondOrderId]).toBe(true);
    expect(state.entries[secondOrderId]).toBeUndefined();
  });

  it("rejects malformed order IDs before invoking the Edge Function", async () => {
    const { loadEmployeePaymentHistory } = await importService();

    await expect(loadEmployeePaymentHistory("not-a-uuid")).rejects.toThrow(
      "A valid order ID is required",
    );
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
  });
});

describe("employee delivery status management", () => {
  const orderId = "55555555-5555-4555-8555-555555555555";
  const transitions = [
    ["Pending", "Preparing"],
    ["Preparing", "Ready for Delivery"],
    ["Ready for Delivery", "Out for Delivery"],
    ["Out for Delivery", "Delivered"],
  ];

  it.each(transitions)("allows the sequential transition %s to %s", async (_current, next) => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      delivery: { orderId, deliveryStatus: next },
    }));

    const { getNextDeliveryStatus, getNextEmployeeDeliveryStatus, setEmployeeDeliveryStatus } = await importService();

    expect(getNextDeliveryStatus(_current)).toBe(next);
    expect(getNextEmployeeDeliveryStatus({ orderType: "Delivery", deliveryStatus: _current })).toBe(next);
    await expect(setEmployeeDeliveryStatus(orderId, next)).resolves.toEqual({
      orderId,
      deliveryStatus: next,
    });
  });

  it.each([
    ["Pending", "Ready for Delivery"],
    ["Preparing", "Out for Delivery"],
    ["Ready for Delivery", "Delivered"],
    ["Delivered", "Preparing"],
  ])("does not expose skipped or terminal transition %s to %s", async (current, next) => {
    const { getNextDeliveryStatus } = await importService();

    expect(getNextDeliveryStatus(current)).not.toBe(next);
    if (current === "Delivered") expect(getNextDeliveryStatus(current)).toBeNull();
  });

  it("returns a backend error when a pickup order has no delivery record", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(400, null, {
      context: { status: 400 },
      message: "The delivery record could not be found.",
    }));

    const { setEmployeeDeliveryStatus } = await importService();

    await expect(setEmployeeDeliveryStatus(orderId, "Preparing")).rejects.toThrow(
      "The delivery status could not be saved",
    );
  });

  it("does not expose a delivery-status control for pickup orders", async () => {
    const { getNextEmployeeDeliveryStatus } = await importService();

    expect(getNextEmployeeDeliveryStatus({ orderType: "Pickup", deliveryStatus: "Pending" })).toBeNull();
  });

  it("handles unauthorized or inactive employee errors without retrying", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(400, null, {
      context: { status: 400 },
      message: "You are not authorized to update delivery status.",
    }));

    const { setEmployeeDeliveryStatus } = await importService();

    await expect(setEmployeeDeliveryStatus(orderId, "Preparing")).rejects.toThrow(
      "The delivery status could not be saved",
    );
    expect(supabaseMock.auth.refreshSession).not.toHaveBeenCalled();
  });

  it("preserves a safe backend error category without exposing database details", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(400, {
      category: "DELIVERY_TRANSITION_INVALID",
      error: "That delivery status transition is not allowed.",
      detail: "update failed for order 55555555-5555-4555-8555-555555555555",
    }, { context: { status: 400 } }));

    const { setEmployeeDeliveryStatus } = await importService();
    const failure = setEmployeeDeliveryStatus(orderId, "Preparing").catch((error) => error);
    const error = await failure;

    expect(error).toMatchObject({
      code: "DELIVERY_TRANSITION_INVALID",
      message: "That delivery status transition is not allowed.",
    });
    expect(error.message).not.toContain("SQLSTATE");
    expect(error.message).not.toContain(orderId);
  });

  it("extracts a safe category from error.context when the response body is unavailable", async () => {
    const context = new Response(JSON.stringify({
      category: "DELIVERY_NOT_FOUND",
      error: "The delivery record could not be found.",
      detail: "SQLSTATE 23503 with customer UUID 55555555-5555-4555-8555-555555555555",
    }), { status: 400, headers: { "content-type": "application/json" } });
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(400, null, { context }));

    const { setEmployeeDeliveryStatus } = await importService();
    const failure = setEmployeeDeliveryStatus(orderId, "Preparing").catch((error) => error);
    const error = await failure;

    expect(error).toMatchObject({
      code: "DELIVERY_NOT_FOUND",
      message: "The delivery record could not be found.",
    });
  });

  it("keeps concurrent updates subject to separate backend transition results", async () => {
    supabaseMock.functions.invoke
      .mockResolvedValueOnce(response(200, {
        success: true,
        delivery: { orderId, deliveryStatus: "Preparing" },
      }))
      .mockResolvedValueOnce(response(400, null, {
        context: { status: 400 },
        message: "That delivery status transition is not allowed.",
      }));

    const { setEmployeeDeliveryStatus } = await importService();
    const results = await Promise.allSettled([
      setEmployeeDeliveryStatus(orderId, "Preparing"),
      setEmployeeDeliveryStatus(orderId, "Ready for Delivery"),
    ]);

    expect(results[0].status).toBe("fulfilled");
    expect(results[1].status).toBe("rejected");
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(2);
  });

  it("does not change order or payment status in the delivery response", async () => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      delivery: { orderId, deliveryId: "66666666-6666-4666-8666-666666666666", deliveryStatus: "Preparing" },
    }));

    const { setEmployeeDeliveryStatus } = await importService();
    const result = await setEmployeeDeliveryStatus(orderId, "Preparing");

    expect(result).not.toHaveProperty("orderStatus");
    expect(result).not.toHaveProperty("paymentStatus");
  });
});

describe("employee delivery fee confirmation", () => {
  const orderId = "77777777-7777-4777-8777-777777777777";

  it.each([0, 125])("submits an explicitly confirmed fee of %s", async (fee) => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(200, {
      success: true,
      order: {
        orderId,
        deliveryFee: fee,
        total: 500 + fee,
        deliveryFeeConfirmed: true,
      },
    }));

    const { setOrderDeliveryFee } = await importService();

    await expect(setOrderDeliveryFee(orderId, fee)).resolves.toMatchObject({
      deliveryFee: fee,
      total: 500 + fee,
      deliveryFeeConfirmed: true,
    });
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith(
      "employee-order-management",
      { body: { action: "set_delivery_fee", orderId, deliveryFee: fee } },
    );
  });

  it.each(["", "   "])("rejects a blank fee value %j before invoking the backend", async (fee) => {
    const { setOrderDeliveryFee } = await importService();

    await expect(setOrderDeliveryFee(orderId, fee)).rejects.toThrow(
      "Enter a delivery fee, or enter 0 to confirm free delivery.",
    );
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
  });

  it("rejects a negative fee before invoking the backend", async () => {
    const { setOrderDeliveryFee } = await importService();

    await expect(setOrderDeliveryFee(orderId, -1)).rejects.toThrow(
      "valid nonnegative delivery fee",
    );
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
  });

  it.each(["not-a-number", "Infinity"])("rejects invalid numeric input %j before invoking the backend", async (fee) => {
    const { setOrderDeliveryFee } = await importService();

    await expect(setOrderDeliveryFee(orderId, fee)).rejects.toThrow(
      "valid nonnegative delivery fee",
    );
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
  });

  it.each([
    ["missing delivery", "The delivery record could not be found."],
    ["paid payment", "The delivery fee cannot be changed after payment is marked Paid."],
    ["active GCash attempt", "The delivery fee cannot be changed while a GCash payment attempt is active."],
  ])("preserves the backend protection for %s", async (_caseName, message) => {
    supabaseMock.functions.invoke.mockResolvedValueOnce(response(400, { error: message }, {
      context: { status: 400 },
    }));

    const { setOrderDeliveryFee } = await importService();

    await expect(setOrderDeliveryFee(orderId, 0)).rejects.toThrow(
      "delivery fee could not be saved",
    );
  });
});
