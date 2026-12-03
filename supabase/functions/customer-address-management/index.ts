import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MAX_BODY_BYTES = 32 * 1024;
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

const addressFields = [
  "regionCode", "region", "provinceCode", "province", "cityCode", "city",
  "barangayCode", "barangay", "street", "houseNumber", "subdivision",
  "landmark", "postalCode", "label",
] as const;

function canonicalizeAddress(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const address = Object.fromEntries(addressFields.map((field) => [
    field,
    typeof input[field] === "string" ? input[field].trim() : "",
  ]));
  return address;
}

function safeAddressMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code || "")
    : "";
  if (code === "42501") return "Your customer session is not authorized.";
  if (code === "22023") return "The delivery address is invalid or outside the supported area.";
  return "The delivery address could not be saved. Please try again.";
}

async function handle(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.includes(origin)) return respond(request, 403, { error: "Origin is not allowed." });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method !== "POST") return respond(request, 405, { error: "Method not allowed." });

  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return respond(request, 401, { error: "Authentication is required." });

  try {
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (authError || !authData.user?.id) return respond(request, 401, { error: "Your session is invalid or expired." });

    const body = await readBody(request);
    if (!body || body.action !== "save_address") return respond(request, 400, { error: "Invalid address request." });

    const expected = body.expectedDeliveryAddress;
    if (expected !== null && typeof expected !== "string") {
      return respond(request, 400, { error: "Invalid address version." });
    }

    const address = canonicalizeAddress(body.address);
    if (!address) return respond(request, 400, { error: "A structured delivery address is required." });

    const { data: customers, error: customerError } = await admin
      .from("customer")
      .select("customer_id, auth_user_id, delivery_address")
      .eq("auth_user_id", authData.user.id);
    if (customerError) throw customerError;
    if (!customers || customers.length !== 1) {
      return respond(request, 403, { error: "Your customer profile could not be verified." });
    }

    const customer = customers[0] as {
      customer_id: string;
      auth_user_id: string;
      delivery_address: string | null;
    };
    if (!customer.customer_id || customer.auth_user_id !== authData.user.id) {
      return respond(request, 403, { error: "Your customer profile could not be verified." });
    }
    if (customer.delivery_address !== expected) {
      return respond(request, 409, { error: "This address was changed elsewhere. Reload it before saving again." });
    }

    const { error: validationError } = await admin.rpc("validate_customer_delivery_address", {
      p_address: { ...address, city: address.city.toLowerCase() },
    });
    if (validationError) return respond(request, 400, { error: safeAddressMessage(validationError) });

    const serialized = JSON.stringify(address);
    const { data: updated, error: updateError } = await admin.rpc(
      "update_customer_delivery_address_atomic",
      {
        p_customer_id: customer.customer_id,
        p_auth_user_id: authData.user.id,
        p_expected_delivery_address: expected,
        p_delivery_address: serialized,
      },
    );
    if (updateError) throw updateError;
    if (updated !== true) {
      return respond(request, 409, { error: "This address was changed elsewhere. Reload it before saving again." });
    }

    return respond(request, 200, { success: true, address });
  } catch (error) {
    console.error("Customer address operation failed", error instanceof Error ? error.name : "unknown");
    return respond(request, 500, { error: "The delivery address could not be saved. Please try again." });
  }
}

Deno.serve(handle);
