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
  return "The order update could not be saved. Please try again.";
}

function safeStatusError(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "You are not authorized to update order status.";
  if (code === "P0002") return "The order could not be found.";
  if (code === "55000") return "That order status transition is not allowed.";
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
