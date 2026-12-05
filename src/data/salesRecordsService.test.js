import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromMock } = vi.hoisted(() => ({ fromMock: vi.fn() }));
vi.mock("../utils/supabase", () => ({ supabase: { from: fromMock } }));

const {
  deduplicateSalesRecords,
  getSalesRecordByOrderId,
  getSalesRecordsByDateRange,
  loadSalesRecords,
} = await import("./salesRecordsService");

function queryBuilder({ pages = [], single = null, error = null } = {}) {
  const calls = { ranges: [], filters: [] };
  const builder = {
    calls,
    select: vi.fn(() => builder),
    order: vi.fn(() => builder),
    gte: vi.fn((...args) => { calls.filters.push(["gte", ...args]); return builder; }),
    lt: vi.fn((...args) => { calls.filters.push(["lt", ...args]); return builder; }),
    eq: vi.fn(() => builder),
    range: vi.fn(async (...args) => {
      calls.ranges.push(args);
      return { data: pages.shift() || [], error };
    }),
    maybeSingle: vi.fn(async () => ({ data: single, error })),
  };
  return builder;
}

const sale = (overrides = {}) => ({
  sales_record_id: "sale-1",
  order_id: "00000000-0000-4000-8000-000000000001",
  order_no: "120501",
  completed_at: "2026-12-05T05:00:00Z",
  order_type: "Pickup",
  subtotal: 100,
  discount_amount: 5,
  delivery_fee: 0,
  total_amount: 95,
  items_snapshot: [],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("sales records service", () => {
  it("loads all pages rather than silently truncating at the API page limit", async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) => sale({
      sales_record_id: `sale-${index}`,
      order_id: `order-${index}`,
    }));
    const firstQuery = queryBuilder({ pages: [firstPage] });
    const secondQuery = queryBuilder({ pages: [[sale({
      sales_record_id: "last-sale",
      order_id: "last-order",
    })]] });
    fromMock.mockReturnValueOnce(firstQuery).mockReturnValueOnce(secondQuery);

    const records = await loadSalesRecords();

    expect(records).toHaveLength(501);
    expect(firstQuery.calls.ranges).toEqual([[0, 499]]);
    expect(secondQuery.calls.ranges).toEqual([[500, 999]]);
    expect(firstQuery.order).toHaveBeenCalledWith("completed_at", { ascending: false });
  });

  it("filters inclusive Manila calendar dates using an exclusive next-day boundary", async () => {
    const query = queryBuilder({ pages: [[sale()]] });
    fromMock.mockReturnValue(query);

    await expect(getSalesRecordsByDateRange("2026-12-05", "2026-12-05")).resolves.toEqual([sale()]);

    expect(query.calls.filters).toEqual([
      ["gte", "completed_at", "2026-12-05T00:00:00+08:00"],
      ["lt", "completed_at", "2026-12-06T00:00:00+08:00"],
    ]);
  });

  it("returns an empty collection when the table has no sales rows", async () => {
    fromMock.mockReturnValue(queryBuilder({ pages: [[]] }));
    await expect(loadSalesRecords()).resolves.toEqual([]);
  });

  it("rejects malformed or reversed date ranges before querying", async () => {
    await expect(loadSalesRecords({ startDate: "2026-02-30", endDate: "2026-03-01" })).rejects.toThrow("valid inclusive");
    await expect(getSalesRecordsByDateRange("2026-12-06", "2026-12-05")).rejects.toThrow("valid inclusive");
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("returns null for missing order records and validates order identifiers", async () => {
    const query = queryBuilder();
    fromMock.mockReturnValue(query);
    await expect(getSalesRecordByOrderId("00000000-0000-4000-8000-000000000001")).resolves.toBeNull();
    await expect(getSalesRecordByOrderId("not-a-uuid")).rejects.toThrow("valid order ID");
  });

  it("deduplicates repeated orders and rejects conflicting duplicates", () => {
    expect(deduplicateSalesRecords([sale(), sale()])).toEqual([sale()]);
    expect(() => deduplicateSalesRecords([
      sale(),
      sale({ total_amount: 96 }),
    ])).toThrow("conflicting duplicate transactions");
  });

  it("surfaces RLS access denials instead of returning an empty report", async () => {
    fromMock.mockReturnValue(queryBuilder({
      error: { message: "permission denied for table sales_records" },
    }));
    await expect(getSalesRecordsByDateRange("2026-12-05", "2026-12-05"))
      .rejects.toThrow("permission denied for table sales_records");
  });
});
