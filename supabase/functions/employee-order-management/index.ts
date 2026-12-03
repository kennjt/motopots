import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const requiredEnv = (name: string) => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const namedKey = (jsonName: string, legacyName: string) => {
  const jsonValue = Deno.env.get(jsonName)?.trim();
  if (jsonValue) {
    const values = JSON.parse(jsonValue) as Record<string, unknown>;
    if (typeof values.default === "string" && values.default.trim()) return values.default.trim();
  }
  const legacyValue = Deno.env.get(legacyName)?.trim();
  if (legacyValue) return legacyValue;
  throw new Error("Missing service configuration.");
};

const supabaseUrl = requiredEnv("SUPABASE_URL");
const serviceRoleKey = namedKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
const allowedOrigins = requiredEnv("EMPLOYEE_ORDER_ALLOWED_ORIGINS").split(",").map((value) => value.trim()).filter(Boolean);
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });

const headers = (request: Request) => ({
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  ...(request.headers.get("origin") && allowedOrigins.includes(request.headers.get("origin")!)
    ? { "access-control-allow-origin": request.headers.get("origin")! }
    : {}),
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "access-control-allow-methods": "POST, OPTIONS",
  vary: "Origin",
});

const respond = (request: Request, status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: headers(request) });

function safeError(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to manage this order.";
  if (code === "22023") return "The delivery fee is invalid or this order cannot be updated.";
  if (code === "P0002") return "The order could not be found.";
  if (code === "55000") return "That order status transition is not allowed.";
  if (code === "22003") return "Insufficient ingredient stock. Review inventory quantities and recipes before preparing this order.";
  return "The order update could not be saved. Please try again.";
}

function safeStatusError(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to update order status.";
  if (code === "P0002") return "The order could not be found.";
  if (code === "55000") return "That order status transition is not allowed.";
  if (code === "22003") return "Insufficient ingredient stock. Review inventory quantities and recipes before preparing this order.";
  if (code === "22023") return "The requested order status is invalid.";
  return "The order status could not be saved. Please try again.";
}

function safeCancellationError(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to manage cancellations.";
  if (code === "P0002") return "The order could not be found.";
  if (code === "55000") return "This cancellation request is no longer pending.";
  if (code === "22023") return "The cancellation decision is invalid.";
  return "The cancellation decision could not be saved. Please try again.";
}

function safePaymentReviewError(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to review this payment.";
  if (code === "P0002") return "The payment or proof could not be found.";
  if (code === "22023") return "The payment decision is invalid.";
  if (code === "55000") return "This payment is no longer eligible for that decision.";
  return "The payment review could not be completed. Please try again.";
}

const deliveryStatusErrorCategories = Object.freeze({
  unauthorized: "DELIVERY_STATUS_UNAUTHORIZED",
  missing: "DELIVERY_NOT_FOUND",
  invalid: "DELIVERY_STATUS_INVALID",
  transition: "DELIVERY_TRANSITION_INVALID",
  unexpected: "DELIVERY_STATUS_UPDATE_FAILED",
});

function getSupabaseErrorCode(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  return code;
}

function getDeliveryStatusErrorCategory(error: unknown) {
  const code = getSupabaseErrorCode(error);
  if (code === "42501") return deliveryStatusErrorCategories.unauthorized;
  if (code === "P0002") return deliveryStatusErrorCategories.missing;
  if (code === "22023") return deliveryStatusErrorCategories.invalid;
  if (code === "55000") return deliveryStatusErrorCategories.transition;
  return deliveryStatusErrorCategories.unexpected;
}

function getDeliveryStatusErrorMessage(category: string) {
  if (category === deliveryStatusErrorCategories.unauthorized) return "You are not authorized to update delivery status.";
  if (category === deliveryStatusErrorCategories.missing) return "The delivery record could not be found.";
  if (category === deliveryStatusErrorCategories.invalid) return "The delivery status is invalid.";
  if (category === deliveryStatusErrorCategories.transition) return "That delivery status transition is not allowed.";
  return "The delivery status could not be saved. Please try again.";
}

function sanitizeDiagnosticMessage(error: unknown) {
  const rawMessage = typeof error === "object" && error !== null && "message" in error
    ? String((error as { message?: unknown }).message || "")
    : "";
  return rawMessage
    .replace(/bearer\s+[^\s]+/gi, "bearer [redacted]")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, "[redacted-uuid]")
    .replace(/(password|token|secret|key)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .slice(0, 300);
}

function logDeliveryStatusFailure(error: unknown) {
  console.error("Employee delivery-status update failed", {
    code: getSupabaseErrorCode(error) || "UNKNOWN",
    message: sanitizeDiagnosticMessage(error) || "Unknown database error.",
  });
}

async function handle(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.includes(origin)) return respond(request, 403, { error: "Origin is not allowed." });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(request) });
  if (request.method !== "POST") return respond(request, 405, { error: "Method not allowed." });

  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return respond(request, 401, { error: "Authentication is required." });
  try {
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (authError || !authData.user) return respond(request, 401, { error: "Your employee session is invalid or expired." });
    const body = await request.json() as Record<string, unknown>;
    if (body.action === "list_orders") {
      const { data: orders, error: listError } = await admin.rpc("list_employee_orders", {
        p_auth_user_id: authData.user.id,
      });
      if (listError) {
        console.error("Employee order retrieval failed", listError);
        return respond(request, 400, { error: "Orders could not be loaded. Please try again." });
      }
      return respond(request, 200, { success: true, orders: Array.isArray(orders) ? orders : [] });
    }
    if (body.action === "list_payment_reviews") {
      const { data: reviews, error: reviewError } = await admin.rpc("list_employee_payment_reviews", {
        p_auth_user_id: authData.user.id,
      });
      if (reviewError) {
        console.error("Employee payment-review retrieval failed", reviewError);
        return respond(request, 400, { error: safePaymentReviewError(reviewError) });
      }
      return respond(request, 200, { success: true, reviews: Array.isArray(reviews) ? reviews : [] });
    }
    if (body.action === "list_payment_history") {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (typeof body.orderId !== "string" || !uuidPattern.test(body.orderId)) {
        return respond(request, 400, { error: "A valid order is required." });
      }
      const { data: payments, error: historyError } = await admin.rpc("list_employee_payment_history", {
        p_auth_user_id: authData.user.id,
        p_order_id: body.orderId,
      });
      if (historyError) {
        console.error("Employee payment-history retrieval failed", historyError);
        return respond(request, 400, { error: safePaymentReviewError(historyError) });
      }
      return respond(request, 200, { success: true, payments: Array.isArray(payments) ? payments : [] });
    }
    if (body.action === "get_payment_proof_url") {
      if (typeof body.orderId !== "string" || typeof body.paymentId !== "string") {
        return respond(request, 400, { error: "A valid order and payment are required." });
      }
      const { data: proof, error: proofError } = await admin.rpc("get_employee_payment_proof", {
        p_auth_user_id: authData.user.id,
        p_order_id: body.orderId,
        p_payment_id: body.paymentId,
      });
      if (proofError) {
        console.error("Employee payment-proof lookup failed", proofError);
        return respond(request, 400, { error: safePaymentReviewError(proofError) });
      }
      const { data: signed, error: signedError } = await admin.storage
        .from("payment-proofs")
        .createSignedUrl(proof.proofPath, 300);
      if (signedError || !signed?.signedUrl) {
        console.error("Employee payment-proof signing failed", signedError);
        return respond(request, 400, { error: "The payment proof could not be opened. Please try again." });
      }
      return respond(request, 200, { success: true, url: signed.signedUrl });
    }
    if (body.action === "set_delivery_status") {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const deliveryStatuses = ["Pending", "Preparing", "Ready for Delivery", "Out for Delivery", "Delivered"];
      if (typeof body.orderId !== "string" || !uuidPattern.test(body.orderId) || typeof body.deliveryStatus !== "string" || !deliveryStatuses.includes(body.deliveryStatus)) {
        return respond(request, 400, { error: "A valid delivery status request is required." });
      }
      const { data, error } = await admin.rpc("set_employee_delivery_status", {
        p_auth_user_id: authData.user.id,
        p_order_id: body.orderId,
        p_delivery_status: body.deliveryStatus,
      });
      if (error) {
        const category = getDeliveryStatusErrorCategory(error);
        logDeliveryStatusFailure(error);
        return respond(request, 400, { category, error: getDeliveryStatusErrorMessage(category) });
      }
      return respond(request, 200, { success: true, delivery: data });
    }
    if (body.action === "resolve_gcash_payment") {
      if (typeof body.orderId !== "string" || typeof body.paymentId !== "string" || !["approve", "reject"].includes(String(body.decision))) {
        return respond(request, 400, { error: "A valid payment decision is required." });
      }
      const { data: payment, error: paymentError } = await admin.rpc("resolve_employee_gcash_payment", {
        p_auth_user_id: authData.user.id,
        p_order_id: body.orderId,
        p_payment_id: body.paymentId,
        p_decision: body.decision,
      });
      if (paymentError) {
        console.error("Employee GCash payment decision failed", paymentError);
        return respond(request, 400, { error: safePaymentReviewError(paymentError) });
      }
      return respond(request, 200, { success: true, payment });
    }
    if (body.action === "mark_cash_payment_paid") {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (typeof body.orderId !== "string" || typeof body.paymentId !== "string" || !uuidPattern.test(body.orderId) || !uuidPattern.test(body.paymentId)) {
        return respond(request, 400, { error: "A valid order and Cash payment are required." });
      }
      const { data: payment, error: paymentError } = await admin.rpc("mark_employee_cash_payment_paid", {
        p_auth_user_id: authData.user.id,
        p_order_id: body.orderId,
        p_payment_id: body.paymentId,
      });
      if (paymentError) {
        console.error("Employee Cash payment confirmation failed", paymentError);
        return respond(request, 400, { error: safePaymentReviewError(paymentError) });
      }
      return respond(request, 200, { success: true, payment });
    }
    if (body.action === "set_order_status") {
      if (typeof body.orderId !== "string" || typeof body.status !== "string") {
        return respond(request, 400, { error: "Invalid order-status request." });
      }
      const { data, error } = await admin.rpc("set_order_status", {
        p_auth_user_id: authData.user.id,
        p_order_id: body.orderId,
        p_order_status: body.status,
      });
      if (error) {
        console.error("Employee order-status RPC failed", error);
        return respond(request, 400, { error: safeStatusError(error) });
      }
      return respond(request, 200, { success: true, order: data });
    }
    if (body.action === "resolve_cancellation") {
      if (typeof body.orderId !== "string" || !["approve", "reject"].includes(String(body.decision))) {
        return respond(request, 400, { error: "Invalid cancellation decision." });
      }
      const remarks = typeof body.remarks === "string" ? body.remarks.slice(0, 500) : null;
      const { data, error } = await admin.rpc("resolve_order_cancellation", {
        p_auth_user_id: authData.user.id,
        p_order_id: body.orderId,
        p_decision: body.decision,
        p_remarks: remarks,
      });
      if (error) {
        console.error("Employee cancellation decision failed", error);
        return respond(request, 400, { error: safeCancellationError(error) });
      }
      return respond(request, 200, { success: true, order: data });
    }
    if (body.action !== "set_delivery_fee" || typeof body.orderId !== "string" || typeof body.deliveryFee !== "number") {
      return respond(request, 400, { error: "Invalid order-management request." });
    }
    if (!Number.isFinite(body.deliveryFee) || body.deliveryFee < 0) {
      return respond(request, 400, { error: "Delivery fee must be a nonnegative number." });
    }
    const { data, error } = await admin.rpc("set_order_delivery_fee", {
      p_auth_user_id: authData.user.id,
      p_order_id: body.orderId,
      p_delivery_fee: body.deliveryFee,
    });
    if (error) {
      console.error("Employee order-management RPC failed", error);
      return respond(request, 400, { error: safeError(error) });
    }
    return respond(request, 200, { success: true, order: data });
  } catch (error) {
    console.error("Employee order management failed", error);
    return respond(request, 500, { error: "The order update could not be saved. Please try again." });
  }
}

Deno.serve(handle);
