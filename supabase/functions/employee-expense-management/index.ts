import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 5 * 1024 * 1024;
const bucket = "expense-receipts";
const expenseSelect = "expense_id, supplier_id, employee_id, expense_category, description, amount, expense_date, receipt_path, receipt_name, receipt_mime, employee:employee_id(username), supplier:supplier_id(supplier_name)";

const env = (name: string) => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error("Missing service configuration.");
  return value;
};
const allowedOrigins = env("EMPLOYEE_ORDER_ALLOWED_ORIGINS")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const serviceKey = () => {
  const json = Deno.env.get("SUPABASE_SECRET_KEYS")?.trim();
  if (json) {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    if (typeof parsed.default === "string" && parsed.default.trim()) return parsed.default;
  }
  return env("SUPABASE_SERVICE_ROLE_KEY");
};
const admin = createClient(env("SUPABASE_URL"), serviceKey(), { auth: { autoRefreshToken: false, persistSession: false } });

const corsHeaders = (request: Request) => ({
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  ...(request.headers.get("origin") && allowedOrigins.includes(request.headers.get("origin")!)
    ? { "access-control-allow-origin": request.headers.get("origin")! }
    : {}),
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version",
  "access-control-allow-methods": "POST, OPTIONS",
  vary: "Origin",
});

const respond = (request: Request, status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), {
  status,
  headers: corsHeaders(request),
});
const fail = (request: Request, status: number, error: string) => respond(request, status, { error });
const safeError = (error: unknown) => {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code || "") : "";
  if (code === "23503") return "The selected employee or supplier could not be found.";
  if (code === "23514") return "The expense amount is invalid.";
  return "The expense could not be saved. Please try again.";
};

async function caller(token: string) {
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) return null;
  const { data: employee, error } = await admin.from("employee").select("employee_id, auth_user_id, role_id, status").eq("auth_user_id", auth.user.id).eq("status", "active").maybeSingle();
  if (error || !employee) return null;
  const { data: role } = await admin.from("role").select("role_name").eq("role_id", employee.role_id).maybeSingle();
  if (String(role?.role_name || "").trim().toLowerCase() !== "owner") return null;
  return employee;
}

function validDate(value: unknown) { return typeof value === "string" && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value; }
function validateInput(body: Record<string, unknown>, update = false) {
  if (update && (typeof body.expenseId !== "string" || !UUID.test(body.expenseId))) throw new Error("A valid expense is required.");
  if (typeof body.employeeId !== "string" || !UUID.test(body.employeeId)) throw new Error("A valid responsible employee is required.");
  if (typeof body.category !== "string" || !body.category.trim() || body.category.length > 120) throw new Error("A valid expense category is required.");
  if (typeof body.amount !== "number" || !Number.isFinite(body.amount) || body.amount <= 0) throw new Error("The expense amount must be greater than zero.");
  if (!validDate(body.date)) throw new Error("A valid expense date is required.");
  if (body.description !== null && body.description !== undefined && (typeof body.description !== "string" || body.description.length > 500)) throw new Error("The expense description is invalid.");
  if (body.supplierId !== null && body.supplierId !== undefined && (typeof body.supplierId !== "string" || !UUID.test(body.supplierId))) throw new Error("The supplier is invalid.");
}
function hasSignature(bytes: Uint8Array, mime: string) {
  if (mime === "application/pdf") {
    if (bytes.length < 16 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") return false;
    const text = new TextDecoder().decode(bytes);
    return text.includes("obj") && (text.includes("%%EOF") || text.includes("startxref"));
  }
  if (mime === "image/jpeg") return bytes.length >= 5 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  if (mime === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    const hasSignatureBytes = signature.every((value, index) => bytes[index] === value);
    return bytes.length >= 33 && hasSignatureBytes && new TextDecoder().decode(bytes.slice(12, 16)) === "IHDR" && new TextDecoder().decode(bytes.slice(-12, -8)) === "IEND";
  }
  if (mime === "image/webp") return bytes.length >= 20 && new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP" && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) + 8 <= bytes.length;
  return false;
}

function decodeBase64(value: string, mime: string) {
  let raw: string;
  try { raw = atob(value); } catch { throw new Error("The receipt content is invalid."); }
  if (raw.length > MAX_BYTES) throw new Error("Receipt files must be 5 MB or smaller.");
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  if (!hasSignature(bytes, mime)) throw new Error("The receipt content does not match its declared file type.");
  return bytes;
}

function isExpenseReceiptPath(path: unknown, expenseId: string): path is string {
  if (!UUID.test(expenseId) || typeof path !== "string") return false;
  const escapedExpenseId = expenseId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escapedExpenseId}/receipt-${UUID.source}\\.(pdf|jpg|jpeg|png|webp)$`).test(path);
}

function receiptExtension(mime: string) {
  return mime === "application/pdf" ? "pdf" : mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
}

async function attachReceipt(body: Record<string, unknown>, expenseId: string) {
  const receipt = body.receipt as Record<string, unknown> | null;
  if (!receipt) return null;
  if (typeof receipt.name !== "string" || typeof receipt.mime !== "string" || !MIME_TYPES.has(receipt.mime) || typeof receipt.content !== "string") throw new Error("The receipt format is invalid.");
  const bytes = decodeBase64(receipt.content, receipt.mime);
  const path = `${expenseId}/receipt-${crypto.randomUUID()}.${receiptExtension(receipt.mime)}`;
  const { error } = await admin.storage.from(bucket).upload(path, bytes, { contentType: receipt.mime, upsert: false });
  if (error) throw new Error("The receipt could not be uploaded.");
  return { path, name: receipt.name.slice(0, 255), mime: receipt.mime };
}

async function handle(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && !allowedOrigins.includes(origin)) return fail(request, 403, "Origin is not allowed.");
  if (request.method === "OPTIONS") return respond(request, 204, {});
  if (request.method !== "POST") return fail(request, 405, "Method not allowed.");
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return fail(request, 401, "Authentication is required.");
  let actor;
  try {
    actor = await caller(token);
  } catch {
    return fail(request, 503, "The employee session could not be verified.");
  }
  if (!actor) return fail(request, 403, "Only active owners can manage expenses.");
  try {
    const body = await request.json() as Record<string, unknown>;
    if (body.action === "list_employees") {
      const { data, error } = await admin.from("employee").select("employee_id, username, status").eq("status", "active").order("username");
      if (error) throw error;
      return respond(request, 200, { success: true, employees: (data || []).map((item) => ({ id: item.employee_id, name: item.username })) });
    }
    if (body.action === "list") {
      const { data, error } = await admin.from("expense").select(expenseSelect).order("expense_date", { ascending: false });
      if (error) throw error;
      return respond(request, 200, { success: true, expenses: (data || []).map(normalize) });
    }
    if (body.action === "receipt_url") {
      if (typeof body.expenseId !== "string" || !UUID.test(body.expenseId)) throw new Error("A valid expense is required.");
      const { data, error } = await admin.from("expense").select("receipt_path").eq("expense_id", body.expenseId).maybeSingle();
      if (error || !data?.receipt_path || !isExpenseReceiptPath(data.receipt_path, body.expenseId)) return fail(request, 404, "The receipt could not be found.");
      const signed = await admin.storage.from(bucket).createSignedUrl(data.receipt_path, 300);
      if (signed.error || !signed.data?.signedUrl) return fail(request, 404, "The receipt could not be opened.");
      return respond(request, 200, { success: true, url: signed.data.signedUrl });
    }
    if (body.action === "delete") {
      if (typeof body.expenseId !== "string" || !UUID.test(body.expenseId)) throw new Error("A valid expense is required.");
      const existing = await admin.from("expense").select("supplier_id, receipt_path").eq("expense_id", body.expenseId).maybeSingle();
      if (existing.error || !existing.data) return fail(request, 404, "The expense could not be found.");
      if (existing.data.supplier_id) return fail(request, 409, "Supplier-linked expenses cannot be deleted here.");
      const result = await admin.from("expense").delete().eq("expense_id", body.expenseId).is("supplier_id", null).select("expense_id").maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) {
        const current = await admin.from("expense").select("supplier_id").eq("expense_id", body.expenseId).maybeSingle();
        if (current.data?.supplier_id) return fail(request, 409, "Supplier-linked expenses cannot be deleted here.");
        return fail(request, 404, "The expense could not be found or is no longer eligible for deletion.");
      }
      let cleanupPending = false;
      let cleanupWarning = "";
      if (existing.data.receipt_path === null) {
        // No receipt cleanup is needed.
      } else if (isExpenseReceiptPath(existing.data.receipt_path, body.expenseId)) {
        const cleanup = await admin.storage.from(bucket).remove([existing.data.receipt_path]);
        if (cleanup.error) {
          cleanupPending = true;
          cleanupWarning = "The stored receipt could not be removed; cleanup is pending.";
        }
      } else {
        cleanupPending = true;
        cleanupWarning = "The stored receipt path could not be safely removed; cleanup is pending.";
      }
      return respond(request, 200, { success: true, ...(cleanupPending ? { cleanupPending, cleanupWarning } : {}) });
    }
    const isUpdate = body.action === "update";
    if (body.action !== "create" && !isUpdate) return fail(request, 400, "Unsupported expense action.");
    validateInput(body, isUpdate);
    const employee = await admin.from("employee").select("employee_id").eq("employee_id", body.employeeId).eq("status", "active").maybeSingle();
    if (employee.error || !employee.data) return fail(request, 400, "The selected employee is not active.");
    if (body.supplierId) { const supplier = await admin.from("supplier").select("supplier_id").eq("supplier_id", body.supplierId).maybeSingle(); if (supplier.error || !supplier.data) return fail(request, 400, "The selected supplier could not be found."); }
    const id = isUpdate ? String(body.expenseId) : crypto.randomUUID();
    const previous = isUpdate ? await admin.from("expense").select("supplier_id, receipt_path").eq("expense_id", id).maybeSingle() : { data: null, error: null };
    if (previous.error || (isUpdate && !previous.data)) return fail(request, 404, "The expense could not be found.");
    if (isUpdate && previous.data.supplier_id) return fail(request, 409, "Supplier-linked expenses cannot be updated here.");
    const uploaded = await attachReceipt(body, id);
    const values = { expense_category: String(body.category).trim(), amount: body.amount, description: body.description ? String(body.description).trim() : null, expense_date: body.date, employee_id: body.employeeId, supplier_id: body.supplierId || null, ...(uploaded ? { receipt_path: uploaded.path, receipt_name: uploaded.name, receipt_mime: uploaded.mime } : body.removeReceipt ? { receipt_path: null, receipt_name: null, receipt_mime: null } : {}) };
    const result = isUpdate
      ? await admin.from("expense").update(values).eq("expense_id", id).is("supplier_id", null).select(expenseSelect).maybeSingle()
      : await admin.from("expense").insert({ expense_id: id, ...values }).select(expenseSelect).single();
    if (result.error) {
      if (uploaded) {
        const cleanup = await admin.storage.from(bucket).remove([uploaded.path]);
        if (cleanup.error) return respond(request, 500, { error: "The expense could not be saved. Receipt cleanup is pending.", cleanupPending: true });
      }
      throw result.error;
    }
    if (isUpdate && !result.data) {
      let cleanupPending = false;
      if (uploaded) {
        const cleanup = await admin.storage.from(bucket).remove([uploaded.path]);
        cleanupPending = Boolean(cleanup.error);
      }
      const current = await admin.from("expense").select("supplier_id").eq("expense_id", id).maybeSingle();
      const error = current.data?.supplier_id
        ? "Supplier-linked expenses cannot be updated here."
        : "The expense could not be found or is no longer eligible for update.";
      return respond(request, current.data?.supplier_id ? 409 : 404, {
        error: cleanupPending ? `${error} Receipt cleanup is pending.` : error,
        ...(cleanupPending ? { cleanupPending: true } : {}),
      });
    }
    let cleanupPending = null;
    let cleanupWarning = "";
    const previousPath = previous.data?.receipt_path;
    if ((uploaded || body.removeReceipt) && isExpenseReceiptPath(previousPath, id)) {
      const cleanup = await admin.storage.from(bucket).remove([previousPath]);
      if (cleanup.error) {
        cleanupPending = true;
        cleanupWarning = "The previous receipt could not be removed; cleanup is pending.";
      }
    } else if ((uploaded || body.removeReceipt) && previousPath) {
      cleanupPending = true;
      cleanupWarning = "The previous receipt path could not be safely removed; cleanup is pending.";
    }
    return respond(request, 200, { success: true, expense: normalize(result.data), ...(cleanupPending ? { cleanupPending, cleanupWarning } : {}) });
  } catch (error) { console.error("Employee expense management failed", error); return fail(request, 400, error instanceof Error && error.message.startsWith("A ") || error instanceof Error && error.message.startsWith("The ") ? error.message : safeError(error)); }
}

function normalize(item: Record<string, unknown>) {
  const employee = item.employee as Record<string, unknown> | null;
  const supplier = item.supplier as Record<string, unknown> | null;
  return { ...item, employee_name: employee?.username || null, supplier_name: supplier?.supplier_name || null };
}
Deno.serve(handle);
