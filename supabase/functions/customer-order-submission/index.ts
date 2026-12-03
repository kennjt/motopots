import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MAX_BODY_BYTES = 256 * 1024;
const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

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
  throw new Error(`Missing ${jsonName} or ${legacyName} configuration.`);
};

const supabaseUrl = requiredEnv("SUPABASE_URL");
const serviceRoleKey = namedKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
const allowedOrigins = requiredEnv("CUSTOMER_ORDER_ALLOWED_ORIGINS")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const corsHeaders = (request: Request) => ({
  ...jsonHeaders,
  ...(request.headers.get("origin") && allowedOrigins.includes(request.headers.get("origin")!)
    ? { "access-control-allow-origin": request.headers.get("origin")! }
    : {}),
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "access-control-allow-methods": "POST, OPTIONS",
  vary: "Origin",
});

const respond = (request: Request, status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders(request) });

async function readBody(request: Request) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) return null;
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function isOwnedProofPath(path: unknown, userId: string): path is string {
  return typeof path === "string" &&
    path.length <= 512 &&
    path.startsWith(`${userId}/`) &&
    !path.includes("..") &&
    path.split("/").length === 2;
}

async function proofExists(path: string, userId: string) {
  if (!isOwnedProofPath(path, userId)) return false;
  const [, fileName] = path.split("/");
  const { data, error } = await admin.storage.from("payment-proofs").list(userId, {
    limit: 100,
    search: fileName,
  });
  return !error && data?.some((entry) => entry.name === fileName) === true;
}

function safeRpcMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to submit this order.";
  if (code === "22023") return "Some order details are invalid or unavailable.";
  if (code === "22003") return "There is not enough ingredient stock for this order.";
  if (code === "23505") return "This order submission was already processed or conflicts with an existing order.";
  return "The order could not be submitted. Please try again.";
}

function safeCancellationMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to request cancellation.";
  if (code === "P0002") return "The order could not be found.";
  if (code === "55000") return "This order is no longer eligible for cancellation.";
  return "The cancellation request could not be saved. Please try again.";
}

function safePaymentRetryMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to retry this payment.";
  if (code === "P0002") return "The order could not be found.";
  if (code === "22023") return "The GCash payment details are invalid.";
  if (code === "55000") return "This order cannot accept another GCash payment attempt.";
  if (code === "23505") return "This payment retry was already processed or conflicts with an existing attempt.";
  return "The GCash payment retry could not be submitted. Please try again.";
}

function safePaymentSubmissionMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to submit this payment.";
  if (code === "P0002") return "The order could not be found.";
  if (code === "22023") return "The GCash payment details are invalid.";
  if (code === "55000") return "This order is not ready to accept a GCash payment.";
  if (code === "23505") return "This payment submission was already processed or conflicts with an existing attempt.";
  return "The GCash payment could not be submitted. Please try again.";
}

async function handle(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.includes(origin)) return respond(request, 403, { error: "Origin is not allowed." });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method !== "POST") return respond(request, 405, { error: "Method not allowed." });

  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return respond(request, 401, { error: "Authentication is required." });

  let authUserId = "";
  try {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return respond(request, 401, { error: "Your session is invalid or expired." });
    authUserId = data.user.id;
    const body = await readBody(request);
    if (!body) return respond(request, 400, { error: "Invalid order request." });

    if (body.action === "list_orders") {
      const { data: orders, error: listError } = await admin.rpc("list_customer_orders", {
        p_auth_user_id: authUserId,
      });
      if (listError) {
        console.error("Customer order retrieval failed", listError);
        return respond(request, 400, { error: "Your orders could not be loaded. Please try again." });
      }
      return respond(request, 200, { success: true, orders: Array.isArray(orders) ? orders : [] });
    }

    if (body.action === "list_delivery_history") {
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (typeof body.orderId !== "string" || !uuidPattern.test(body.orderId)) {
        return respond(request, 400, { error: "A valid order is required." });
      }
      const { data: history, error: historyError } = await admin.rpc("list_customer_delivery_history", {
        p_auth_user_id: authUserId,
        p_order_id: body.orderId,
      });
      if (historyError) {
        console.error("Customer delivery-history retrieval failed", historyError);
        return respond(request, 400, { error: "The delivery progress could not be loaded. Please try again." });
      }
      return respond(request, 200, { success: true, history: Array.isArray(history) ? history : [] });
    }

    if (body.action === "request_cancellation") {
      if (typeof body.orderId !== "string") {
        return respond(request, 400, { error: "A valid order is required." });
      }
      const remarks = typeof body.remarks === "string" ? body.remarks.slice(0, 500) : null;
      const { data: cancellation, error: cancellationError } = await admin.rpc("request_order_cancellation", {
        p_auth_user_id: authUserId,
        p_order_id: body.orderId,
        p_remarks: remarks,
      });
      if (cancellationError) {
        console.error("Customer cancellation request failed", cancellationError);
        return respond(request, 400, { error: safeCancellationMessage(cancellationError) });
      }
      return respond(request, 200, { success: true, order: cancellation });
    }

    if (body.action === "submit_gcash_payment") {
      if (typeof body.orderId !== "string" || typeof body.idempotencyKey !== "string") {
        return respond(request, 400, { error: "A valid order and payment-attempt key are required." });
      }
      const proofPath = typeof body.paymentProofPath === "string" ? body.paymentProofPath : null;
      if (!isOwnedProofPath(proofPath, authUserId)) {
        return respond(request, 400, { error: "A valid customer-owned GCash proof is required." });
      }
      const { data: payment, error: paymentError } = await admin.rpc("submit_customer_gcash_payment", {
        p_auth_user_id: authUserId,
        p_order_id: body.orderId,
        p_request: {
          idempotencyKey: body.idempotencyKey,
          referenceNumber: body.referenceNumber,
          paymentProofPath: proofPath,
        },
      });
      if (paymentError) {
        console.error("Customer GCash payment submission failed", paymentError);
        return respond(request, 400, {
          error: safePaymentSubmissionMessage(paymentError),
          proofCleanedUp: false,
          proofReconciliationRequired: true,
        });
      }
      if (payment?.duplicate && payment.paymentProofPath !== proofPath && isOwnedProofPath(proofPath, authUserId)) {
        await admin.storage.from("payment-proofs").remove([proofPath]);
      }
      return respond(request, 200, { success: true, order: payment });
    }

    if (body.action === "retry_gcash_payment") {
      if (typeof body.orderId !== "string" || typeof body.idempotencyKey !== "string") {
        return respond(request, 400, { error: "A valid order and payment-attempt key are required." });
      }
      const proofPath = typeof body.paymentProofPath === "string" ? body.paymentProofPath : null;
      if (!isOwnedProofPath(proofPath, authUserId)) {
        return respond(request, 400, { error: "A valid customer-owned GCash proof is required." });
      }
      if (!(await proofExists(String(proofPath), authUserId))) {
        return respond(request, 400, { error: "The payment proof could not be verified. Please upload it again." });
      }
      const { data: retry, error: retryError } = await admin.rpc("retry_customer_gcash_payment", {
        p_auth_user_id: authUserId,
        p_order_id: body.orderId,
        p_request: {
          idempotencyKey: body.idempotencyKey,
          referenceNumber: body.referenceNumber,
          paymentProofPath: proofPath,
        },
      });
      if (retryError) {
        console.error("Customer GCash payment retry failed", retryError);
        return respond(request, 400, {
          error: safePaymentRetryMessage(retryError),
          proofCleanedUp: false,
          proofReconciliationRequired: true,
        });
      }
      if (retry?.duplicate && retry.paymentProofPath !== proofPath && isOwnedProofPath(proofPath, authUserId)) {
        await admin.storage.from("payment-proofs").remove([proofPath]);
      }
      return respond(request, 200, { success: true, order: retry });
    }

    const paymentMethod = body.paymentMethod;
    const orderType = body.orderType;
    const proofPath = typeof body.paymentProofPath === "string" ? body.paymentProofPath : null;
    if (orderType === "Delivery" && paymentMethod === "GCash" && (body.referenceNumber || proofPath)) {
      return respond(request, 400, { error: "Delivery GCash details can be submitted after the delivery fee is confirmed." });
    }
    if (orderType !== "Delivery" && paymentMethod === "GCash" && !isOwnedProofPath(proofPath, authUserId)) {
      return respond(request, 400, { error: "A valid customer-owned GCash proof is required." });
    }
    if (orderType !== "Delivery" && paymentMethod === "GCash" && !(await proofExists(String(proofPath), authUserId))) {
      return respond(request, 400, { error: "The payment proof could not be verified. Please upload it again." });
    }
    if (paymentMethod === "Cash" && proofPath) {
      return respond(request, 400, { error: "Cash orders cannot include payment proof." });
    }

    const { data: result, error: rpcError } = await admin.rpc("submit_customer_order", {
      p_auth_user_id: authUserId,
      p_request: body,
    });
    if (rpcError) {
      let proofCleanedUp = false;
      if (proofPath && isOwnedProofPath(proofPath, authUserId)) {
        const { error: cleanupError } = await admin.storage.from("payment-proofs").remove([proofPath]);
        proofCleanedUp = !cleanupError;
      }
      console.error("Customer order RPC failed", rpcError);
      return respond(request, 400, { error: safeRpcMessage(rpcError), proofCleanedUp });
    }
    if (result?.duplicate && proofPath && result.paymentProofPath !== proofPath && isOwnedProofPath(proofPath, authUserId)) {
      await admin.storage.from("payment-proofs").remove([proofPath]);
    }
    return respond(request, 200, { success: true, order: result });
  } catch (error) {
    console.error("Customer order submission failed", error);
    return respond(request, 500, { error: "The order could not be submitted. Please try again." });
  }
}

Deno.serve(handle);
