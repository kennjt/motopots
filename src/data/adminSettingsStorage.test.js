import { beforeEach, describe, expect, it, vi } from "vitest";

const { supabaseMock, openAdminDatabaseMock } = vi.hoisted(() => ({
  supabaseMock: {
    auth: { getUser: vi.fn() },
    from: vi.fn(),
  },
  openAdminDatabaseMock: vi.fn(),
}));

vi.mock("../utils/supabase", () => ({ supabase: supabaseMock }));
vi.mock("./adminDatabase", () => ({ openAdminDatabase: openAdminDatabaseMock }));

const authUserId = "11111111-1111-4111-8111-111111111111";
const employeeId = "22222222-2222-4222-8222-222222222222";
const roleId = "33333333-3333-4333-8333-333333333333";
const settingsId = "44444444-4444-4444-8444-444444444444";

const createTerminal = (value) => ({
  select: vi.fn(() => createTerminal(value)),
  order: vi.fn(() => createTerminal(value)),
  limit: vi.fn(() => createTerminal(value)),
  eq: vi.fn(() => createTerminal(value)),
  maybeSingle: vi.fn(async () => value),
});

const importStorage = async () => {
  vi.resetModules();
  return import("./adminSettingsStorage.js");
};

beforeEach(() => {
  vi.resetAllMocks();
  supabaseMock.auth.getUser.mockResolvedValue({ data: { user: { id: authUserId } }, error: null });
  openAdminDatabaseMock.mockRejectedValue(new Error("IndexedDB is unavailable."));
  globalThis.localStorage = {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
  };
  globalThis.window = {
    dispatchEvent: vi.fn(),
  };
});

describe("store settings employee foreign-key mapping", () => {
  it("uses employee.employee_id for initial singleton creation", async () => {
    const state = { settings: null, insertPayload: null, updatePayload: null };
    const initialized = {
      store_settings_id: settingsId,
      store_name: "Motopot's Food House",
      availability_mode: "AUTO",
      status_message: null,
      updated_by: employeeId,
    };

    supabaseMock.from.mockImplementation((table) => {
      if (table === "store_settings") {
        return {
          select: vi.fn(() => ({
            order: vi.fn(() => ({
              limit: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({ data: state.settings, error: null })),
              })),
            })),
          })),
          insert: vi.fn((payload) => {
            state.insertPayload = payload;
            state.settings = initialized;
            return {
              select: vi.fn(() => ({ single: vi.fn(async () => ({ data: initialized, error: null })) })),
            };
          }),
          update: vi.fn((payload) => {
            state.updatePayload = payload;
            return { eq: vi.fn(async () => ({ error: null })) };
          }),
        };
      }
      if (table === "employee") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({
                  data: { employee_id: employeeId, role_id: roleId, status: "active" },
                  error: null,
                })),
              })),
            })),
          })),
        };
      }
      if (table === "role") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: { role_name: "Owner" }, error: null })),
            })),
          })),
        };
      }
      if (table === "store_operating_hours") return createTerminal({ data: [], error: null });
      throw new Error(`Unexpected table: ${table}`);
    });

    const { saveStoreStatus } = await importStorage();
    await saveStoreStatus("automatic");

    expect(state.insertPayload).toMatchObject({
      store_name: "Motopot's Food House",
      availability_mode: "AUTO",
      updated_by: employeeId,
    });
    expect(state.insertPayload.updated_by).not.toBe(authUserId);
    expect(state.updatePayload.updated_by).toBe(employeeId);
  });

  it("uses the employee UUID for subsequent saves without reinitializing settings", async () => {
    const state = { insertCalls: 0, updatePayload: null };
    const existing = {
      store_settings_id: settingsId,
      store_name: "Existing Store",
      availability_mode: "AUTO",
      updated_by: employeeId,
    };

    supabaseMock.from.mockImplementation((table) => {
      if (table === "store_settings") {
        return {
          select: vi.fn(() => ({
            order: vi.fn(() => ({
              limit: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: existing, error: null })) })),
            })),
          })),
          insert: vi.fn(() => {
            state.insertCalls += 1;
            return { select: vi.fn(() => ({ single: vi.fn() })) };
          }),
          update: vi.fn((payload) => {
            state.updatePayload = payload;
            return { eq: vi.fn(async () => ({ error: null })) };
          }),
        };
      }
      if (table === "employee") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({
                maybeSingle: vi.fn(async () => ({
                  data: { employee_id: employeeId, role_id: roleId, status: "active" },
                  error: null,
                })),
              })),
            })),
          })),
        };
      }
      if (table === "role") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: { role_name: "Owner" }, error: null })),
            })),
          })),
        };
      }
      if (table === "store_operating_hours") return createTerminal({ data: [], error: null });
      throw new Error(`Unexpected table: ${table}`);
    });

    const { saveStoreStatus } = await importStorage();
    await saveStoreStatus("open");

    expect(state.insertCalls).toBe(0);
    expect(state.updatePayload).toMatchObject({ availability_mode: "OPEN", updated_by: employeeId });
    expect(state.updatePayload.updated_by).not.toBe(authUserId);
  });
});
