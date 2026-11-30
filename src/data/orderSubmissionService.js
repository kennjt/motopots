import { customerSupabase } from "../utils/customerSupabase";

export const ORDER_SUBMISSION_ATTEMPT_KEY = "motopots-order-submission-attempt";
export const PAYMENT_RETRY_ATTEMPT_KEY = "motopots-gcash-payment-retry-attempt";

export function createGcashPaymentAttemptKey() {
  return createSubmissionUuid();
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createSubmissionUuid() {
  if (typeof crypto?.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto?.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function hashString(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function getCartFingerprint(cartItems) {
  return JSON.stringify(
    (Array.isArray(cartItems) ? cartItems : [])
      .map((item) => ({
        menuItemId: item?.menuItemId || item?.productId || "",
        variantId: item?.variantId || item?.variant || "",
        optionIds: Array.isArray(item?.optionIds)
          ? [...item.optionIds].map(String).sort()
          : [],
        notesHash: hashString(String(item?.notes || "")),
        quantity: Number(item?.quantity) || 0,
      }))
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
  );
}

function normalizeAttempt(stored) {
  if (
    !stored ||
    typeof stored !== "object" ||
    !UUID_PATTERN.test(String(stored.key)) ||
    typeof stored.cartFingerprint !== "string"
  ) {
    return null;
  }
  return {
    key: stored.key,
    cartFingerprint: stored.cartFingerprint,
    proofPath: typeof stored.proofPath === "string" ? stored.proofPath : null,
  };
}

function readStoredAttempts() {
  try {
    const stored = JSON.parse(
      localStorage.getItem(ORDER_SUBMISSION_ATTEMPT_KEY) || "null",
    );
    const rawAttempts = Array.isArray(stored?.attempts)
      ? stored.attempts
      : stored
        ? [stored]
        : [];
    const attempts = rawAttempts.map(normalizeAttempt).filter(Boolean);
    if (stored !== null && !attempts.length) {
      localStorage.removeItem(ORDER_SUBMISSION_ATTEMPT_KEY);
    }
    return attempts;
  } catch {
    try {
      localStorage.removeItem(ORDER_SUBMISSION_ATTEMPT_KEY);
    } catch {
      // Storage is unavailable; the caller will use an in-memory attempt.
    }
  }
  return [];
}

function writeStoredAttempts(attempts) {
  try {
    if (attempts.length) {
      localStorage.setItem(
        ORDER_SUBMISSION_ATTEMPT_KEY,
        JSON.stringify({ attempts }),
      );
    } else {
      localStorage.removeItem(ORDER_SUBMISSION_ATTEMPT_KEY);
    }
    return true;
  } catch {
    return false;
  }
}

function readStoredPaymentRetryAttempts() {
  try {
    const stored = JSON.parse(
      localStorage.getItem(PAYMENT_RETRY_ATTEMPT_KEY) || "null",
    );
    const rawAttempts = Array.isArray(stored?.attempts)
      ? stored.attempts
      : stored
        ? [stored]
        : [];
    return rawAttempts.filter(
      (attempt) =>
        attempt &&
        typeof attempt === "object" &&
        UUID_PATTERN.test(String(attempt.key)) &&
        typeof attempt.orderId === "string" &&
        attempt.orderId.length > 0,
    );
  } catch {
    return [];
  }
}

function writeStoredPaymentRetryAttempts(attempts) {
  try {
    if (attempts.length) {
      localStorage.setItem(
        PAYMENT_RETRY_ATTEMPT_KEY,
        JSON.stringify({ attempts }),
      );
    } else {
      localStorage.removeItem(PAYMENT_RETRY_ATTEMPT_KEY);
    }
    return true;
  } catch {
    return false;
  }
}

export function getOrCreateOrderSubmissionAttempt(cartItems) {
  const cartFingerprint = getCartFingerprint(cartItems);
  const stored = readStoredAttempts().find(
    (attempt) => attempt.cartFingerprint === cartFingerprint,
  );
  if (stored?.cartFingerprint === cartFingerprint) return stored;

  const attempt = { key: createSubmissionUuid(), cartFingerprint, proofPath: null };
  writeStoredAttempts([...readStoredAttempts(), attempt]);
  return attempt;
}

export function hasReusableOrderSubmissionProof(cartItems) {
  return Boolean(getStoredOrderSubmissionAttempt(cartItems)?.proofPath);
}

export function getStoredOrderSubmissionAttempt(cartItems) {
  const cartFingerprint = getCartFingerprint(cartItems);
  return (
    readStoredAttempts().find(
      (attempt) => attempt.cartFingerprint === cartFingerprint,
    ) || null
  );
}

export function setOrderSubmissionProofPath(attempt, proofPath) {
  if (!attempt?.key) return;
  const attempts = readStoredAttempts();
  const updated = attempts.map((stored) =>
    stored.key === attempt.key ? { ...stored, proofPath: proofPath || null } : stored,
  );
  writeStoredAttempts(updated);
}

export function clearOrderSubmissionProofPath(attempt) {
  setOrderSubmissionProofPath(attempt, null);
}

export function clearOrderSubmissionAttempt(attempt) {
  try {
    if (!attempt?.key) return;
    const attempts = readStoredAttempts().filter(
      (stored) => stored.key !== attempt.key,
    );
    writeStoredAttempts(attempts);
  } catch {
    // Storage is unavailable; there is nothing durable to clear.
  }
}

export function getOrCreateGcashPaymentRetryAttempt(orderId) {
  if (typeof orderId !== "string" || !orderId.trim()) return null;
  const normalizedOrderId = orderId.trim();
  const attempts = readStoredPaymentRetryAttempts();
  const existing = attempts.find((attempt) => attempt.orderId === normalizedOrderId);
  if (existing) {
    return {
      key: existing.key,
      orderId: existing.orderId,
      proofPath: typeof existing.proofPath === "string" ? existing.proofPath : null,
    };
  }
  const attempt = {
    key: createSubmissionUuid(),
    orderId: normalizedOrderId,
    proofPath: null,
  };
  writeStoredPaymentRetryAttempts([...attempts, attempt]);
  return attempt;
}

export function setGcashPaymentRetryProofPath(attempt, proofPath) {
  if (!attempt?.key || !attempt?.orderId) return;
  const attempts = readStoredPaymentRetryAttempts();
  writeStoredPaymentRetryAttempts(
    attempts.map((stored) =>
      stored.key === attempt.key
        ? { ...stored, proofPath: proofPath || null }
        : stored,
    ),
  );
}

export function clearGcashPaymentRetryAttempt(attempt) {
  if (!attempt?.key) return;
  const attempts = readStoredPaymentRetryAttempts().filter(
    (stored) => stored.key !== attempt.key,
  );
  writeStoredPaymentRetryAttempts(attempts);
}

export async function submitCustomerOrder(request) {
  const { data, error } = await customerSupabase.functions.invoke(
    "customer-order-submission",
    { body: request },
  );

  if (error) {
    let details = null;
    try {
      if (error.context instanceof Response) details = await error.context.clone().json();
    } catch {
      // The response body may be unavailable after a network failure.
    }
    const submissionError = new Error(
      details?.error || error.message || "The order could not be submitted.",
    );
    submissionError.proofCleanedUp = details?.proofCleanedUp === true;
    throw submissionError;
  }
  if (!data?.success || !data.order) {
    throw new Error(data?.error || "The order could not be submitted.");
  }
  return data.order;
}

export async function retryCustomerGcashPayment({
  orderId,
  idempotencyKey,
  referenceNumber,
  paymentProofPath,
}) {
  const { data, error } = await customerSupabase.functions.invoke(
    "customer-order-submission",
    {
      body: {
        action: "retry_gcash_payment",
        orderId,
        idempotencyKey,
        referenceNumber,
        paymentProofPath,
      },
    },
  );

  if (error) {
    let details = null;
    try {
      if (error.context instanceof Response) details = await error.context.clone().json();
    } catch {
      // The response body may be unavailable after a network failure.
    }
    const retryError = new Error(
      details?.error || error.message || "The GCash payment retry could not be submitted.",
    );
    retryError.proofCleanedUp = details?.proofCleanedUp === true;
    throw retryError;
  }
  if (!data?.success || !data.order) {
    throw new Error(data?.error || "The GCash payment retry could not be submitted.");
  }
  return data.order;
}

export async function submitCustomerGcashPayment({
  orderId,
  idempotencyKey,
  referenceNumber,
  paymentProofPath,
}) {
  const { data, error } = await customerSupabase.functions.invoke(
    "customer-order-submission",
    {
      body: {
        action: "submit_gcash_payment",
        orderId,
        idempotencyKey,
        referenceNumber,
        paymentProofPath,
      },
    },
  );

  if (error) {
    let details = null;
    try {
      if (error.context instanceof Response) details = await error.context.clone().json();
    } catch {
      // The response body may be unavailable after a network failure.
    }
    const paymentError = new Error(
      details?.error || error.message || "The GCash payment could not be submitted.",
    );
    paymentError.proofCleanedUp = details?.proofCleanedUp === true;
    throw paymentError;
  }
  if (!data?.success || !data.order) {
    throw new Error(data?.error || "The GCash payment could not be submitted.");
  }
  return data.order;
}

export async function loadCustomerOrders() {
  const { data, error } = await customerSupabase.functions.invoke(
    "customer-order-submission",
    { body: { action: "list_orders" } },
  );
  if (error || !data?.success || !Array.isArray(data.orders)) {
    throw new Error("Your orders could not be loaded. Please try again.");
  }
  return data.orders;
}

export async function loadCustomerDeliveryHistory(orderId) {
  if (typeof orderId !== "string" || !UUID_PATTERN.test(orderId)) {
    throw new Error("A valid order ID is required.");
  }
  const { data, error } = await customerSupabase.functions.invoke(
    "customer-order-submission",
    { body: { action: "list_delivery_history", orderId } },
  );
  if (error || !data?.success || !Array.isArray(data.history)) {
    throw new Error(data?.error || "The delivery progress could not be loaded. Please try again.");
  }
  return data.history;
}

export async function requestCustomerOrderCancellation(orderId, remarks = "") {
  if (!orderId) throw new Error("A valid order is required.");
  const { data, error } = await customerSupabase.functions.invoke(
    "customer-order-submission",
    { body: { action: "request_cancellation", orderId, remarks } },
  );
  if (error) throw new Error("The cancellation request could not be saved. Please try again.");
  if (!data?.success || !data.order) {
    throw new Error(data?.error || "The cancellation request could not be saved.");
  }
  return data.order;
}
