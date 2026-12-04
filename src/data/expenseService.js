import { supabase } from "../utils/supabase";

const RECEIPT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const MAX_RECEIPT_SIZE = 5 * 1024 * 1024;

function normalizeExpense(record) {
  return {
    ...record,
    id: record.expense_id,
    category: record.expense_category,
    date: record.expense_date,
    employeeId: record.employee_id,
    employeeName: record.employee_name || "Unknown employee",
    supplierId: record.supplier_id || null,
    supplierName: record.supplier_name || null,
    receipt: record.receipt_path
      ? { name: record.receipt_name, type: record.receipt_mime, path: record.receipt_path }
      : null,
    source: "database",
  };
}

async function call(action, payload = {}) {
  const { data, error } = await supabase.functions.invoke("employee-expense-management", {
    body: { action, ...payload },
  });
  if (error) {
    const cleanupMessage = data?.cleanupPending ? " Receipt cleanup is pending." : "";
    throw new Error(`${data?.error || error.message || "The expense request failed."}${cleanupMessage}`);
  }
  if (!data?.success) throw new Error(data?.error || "The expense request failed.");
  return data;
}

export async function listExpenses() {
  const { expenses } = await call("list");
  return (expenses || []).map(normalizeExpense);
}

export async function listExpenseEmployees() {
  const { employees } = await call("list_employees");
  return employees || [];
}

export async function saveDatabaseExpense(expense, { receiptFile = null, removeReceipt = false } = {}) {
  if (receiptFile && (!RECEIPT_TYPES.includes(receiptFile.type) || receiptFile.size > MAX_RECEIPT_SIZE)) {
    throw new Error("Receipt files must be PDF, JPEG, PNG, or WebP and 5 MB or smaller.");
  }
  let receipt = null;
  if (receiptFile) {
    const buffer = await receiptFile.arrayBuffer();
    let binary = "";
    new Uint8Array(buffer).forEach((byte) => { binary += String.fromCharCode(byte); });
    receipt = { name: receiptFile.name, mime: receiptFile.type, content: btoa(binary) };
  }
  const response = await call(expense.id ? "update" : "create", {
    expenseId: expense.id || undefined,
    category: expense.category,
    amount: expense.amount,
    description: expense.description,
    date: expense.date,
    employeeId: expense.employeeId,
    supplierId: expense.supplierId || null,
    receipt,
    removeReceipt,
  });
  const savedExpense = normalizeExpense(response.expense);
  if (response.cleanupPending) savedExpense.cleanupPending = true;
  return savedExpense;
}

export async function deleteDatabaseExpense(expenseId) {
  return call("delete", { expenseId });
}

export async function getExpenseReceiptUrl(expenseId) {
  const { url } = await call("receipt_url", { expenseId });
  return url;
}

