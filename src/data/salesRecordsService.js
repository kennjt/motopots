import { supabase } from "../utils/supabase";

const PAGE_SIZE = 500;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MANILA_OFFSET = "+08:00";

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function deduplicateSalesRecords(records) {
  const seen = new Map();
  return records.filter((record) => {
    if (!record || typeof record !== "object") {
      throw new Error("Sales records could not be loaded: a record is malformed.");
    }
    const key = record.order_id;
    if (typeof key !== "string" || !key.trim()) {
      throw new Error("Sales records could not be loaded: a record is missing its order ID.");
    }
    const prior = seen.get(key);
    if (prior && stableSerialize(prior) !== stableSerialize(record)) {
      throw new Error(`Sales records contain conflicting duplicate transactions for ${key}.`);
    }
    if (prior) return false;
    seen.set(key, record);
    return true;
  });
}

function isValidDate(value) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function nextDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function validateDateRange(startDate, endDate) {
  if (startDate === undefined && endDate === undefined) return;
  if (!isValidDate(startDate) || !isValidDate(endDate) || startDate > endDate) {
    throw new Error("A valid inclusive start and end date are required.");
  }
}

function createSalesRecordsQuery(startDate, endDate) {
  let query = supabase
    .from("sales_records")
    .select("*")
    .order("completed_at", { ascending: false });
  if (startDate !== undefined) {
    query = query
      .gte("completed_at", `${startDate}T00:00:00${MANILA_OFFSET}`)
      .lt("completed_at", `${nextDate(endDate)}T00:00:00${MANILA_OFFSET}`);
  }
  return query;
}

async function querySalesRecords(startDate, endDate) {
  validateDateRange(startDate, endDate);
  const records = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await createSalesRecordsQuery(startDate, endDate)
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Sales records could not be loaded: ${error.message || "Unknown database error."}`);
    }
    if (!Array.isArray(data)) {
      throw new Error("Sales records could not be loaded: the database returned an invalid response.");
    }
    records.push(...data);
    if (data.length < PAGE_SIZE) return deduplicateSalesRecords(records);
  }
}

export async function loadSalesRecords({ startDate, endDate } = {}) {
  return querySalesRecords(startDate, endDate);
}

export async function getSalesRecordByOrderId(orderId) {
  if (typeof orderId !== "string" || !UUID_PATTERN.test(orderId)) {
    throw new Error("A valid order ID is required.");
  }
  const { data, error } = await supabase
    .from("sales_records")
    .select("*")
    .eq("order_id", orderId)
    .maybeSingle();
  if (error) {
    throw new Error(`The sales record could not be loaded: ${error.message || "Unknown database error."}`);
  }
  return data ?? null;
}

export async function getSalesRecordsByDateRange(startDate, endDate) {
  return querySalesRecords(startDate, endDate);
}

export { deduplicateSalesRecords };
