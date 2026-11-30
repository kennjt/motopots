import { openAdminDatabase } from "./adminDatabase";
import { supabase } from "../utils/supabase";

const LEGACY_KEYS = {
  schedule: "motopots-operating-hours",
  availability: "motopots-store-availability",
  status: "motopots-store-status",
  employees: "motopots-employees",
  shifts: "motopots-shifts",
};
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const STORE_TIME_ZONE = "Asia/Manila";
const SCHEDULE_DAYS = WEEKDAYS.slice(1).concat(WEEKDAYS[0]);
const DEFAULT_STORE_NAME = "Motopot's Food House";

const formatDatabaseTime = (value) => {
  if (typeof value !== "string") return "";
  return value.slice(0, 5);
};

const normalizeDatabaseDay = (value) => {
  if (typeof value === "number" && value >= 0 && value <= 6) return WEEKDAYS[value];
  const normalized = String(value || "").trim().toLowerCase();
  return WEEKDAYS.find((day) => day.toLowerCase() === normalized) || null;
};

const createDatabaseSchedule = (rows) => {
  if (!rows?.length) return null;
  const schedule = Object.fromEntries(
    SCHEDULE_DAYS.map((day) => [day, { enabled: false, opening: "", closing: "" }]),
  );
  rows.forEach((row) => {
    const day = normalizeDatabaseDay(row.day_of_week);
    if (!day) return;
    schedule[day] = {
      enabled: !row.is_closed,
      opening: formatDatabaseTime(row.opening_time),
      closing: formatDatabaseTime(row.closing_time),
    };
  });
  return validateSchedule(schedule);
};

const getStoreSettings = async () => {
  const { data, error } = await supabase
    .from("store_settings")
    .select("store_settings_id, store_name, availability_mode, status_message, updated_by, updated_at")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
};

const getCurrentAuthUserId = async () => {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.id) {
    throw error || new Error("An authenticated employee is required to update store settings.");
  }
  return data.user.id;
};

const getCurrentOwnerEmployeeId = async () => {
  const authUserId = await getCurrentAuthUserId();
  const { data: employee, error: employeeError } = await supabase
    .from("employee")
    .select("employee_id, role_id, status")
    .eq("auth_user_id", authUserId)
    .eq("status", "active")
    .maybeSingle();

  if (employeeError) throw employeeError;
  if (!employee?.employee_id) {
    throw new Error("The active employee account could not be verified.");
  }

  const { data: roleRecord, error: roleError } = await supabase
    .from("role")
    .select("role_name")
    .eq("role_id", employee.role_id)
    .maybeSingle();

  if (roleError) throw roleError;
  if (roleRecord?.role_name?.trim().toLowerCase() !== "owner") {
    throw new Error("Only an active Owner can update store settings.");
  }

  return employee.employee_id;
};

const ensureStoreSettings = async (employeeId, availabilityMode) => {
  const existing = await getStoreSettings();
  if (existing?.store_settings_id) return existing;

  let configuredName;
  try {
    configuredName = localStorage.getItem("motopots-store-name")?.trim();
  } catch (error) {
    console.error("Unable to read the optional cached store name.", error);
  }
  const { data, error } = await supabase
    .from("store_settings")
    .insert({
      store_name: configuredName || DEFAULT_STORE_NAME,
      availability_mode: availabilityMode,
      status_message: null,
      updated_by: employeeId,
      updated_at: new Date().toISOString(),
    })
    .select("store_settings_id, store_name, availability_mode, status_message, updated_by, updated_at")
    .single();

  if (!error && data) return data;

  if (error?.code === "23505") {
    const concurrentSettings = await getStoreSettings();
    if (concurrentSettings?.store_settings_id) return concurrentSettings;
  }

  if (error) {
    console.error("Unable to initialize store settings in Supabase.", {
      code: error.code,
      message: error.message,
      details: error.details,
      hint: error.hint,
    });
    throw error;
  }

  throw new Error("Supabase did not return the initialized store settings record.");
};

const getStoreDate = (date = new Date()) => {
  const parts = getClockParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const getTodaysClosure = async (date = new Date()) => {
  const { data, error } = await supabase
    .from("store_closure")
    .select("closure_id, closure_date, is_closed, opening_time, closing_time, reason, created_by, created_at")
    .eq("closure_date", getStoreDate(date))
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
};

const getSupabaseSchedule = async () => {
  const { data, error } = await supabase
    .from("store_operating_hours")
    .select("operating_hours_id, day_of_week, is_closed, opening_time, closing_time")
    .order("day_of_week");
  if (error) throw error;
  return createDatabaseSchedule(data);
};

const readLocalSchedule = async () => {
  try {
    const saved = await runStore("settings", "readonly", (store) => store.get("schedule"));
    if (saved?.value) return validateSchedule(saved.value);
    const legacy = readLocalJson(LEGACY_KEYS.schedule);
    const normalized = validateSchedule(legacy);
    if (normalized) await migrateSettingRecord("schedule", normalized);
    return normalized;
  } catch (error) {
    const legacy = readLocalJson(LEGACY_KEYS.schedule);
    if (legacy !== undefined) {
      const normalized = validateSchedule(legacy);
      await migrateSettingRecord("schedule", normalized);
      return normalized;
    }
    if (isIndexedDbUnavailable(error)) return null;
    throw error;
  }
};

const runStore = async (storeName, mode, operation) => {
  const database = await openAdminDatabase();
  return new Promise((resolve, reject) => {
    let result;
    let transaction;

    try {
      transaction = database.transaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      if (request) {
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => reject(request.error || new Error(`Unable to access the ${storeName} store.`));
      }
    } catch (error) {
      database.close();
      reject(error);
      return;
    }

    transaction.oncomplete = () => {
      database.close();
      resolve(result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error(`The ${storeName} transaction failed.`));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error(`The ${storeName} transaction was aborted.`));
    };
  });
};

const readLocalJson = (key) => {
  const raw = localStorage.getItem(key);
  return raw === null ? undefined : JSON.parse(raw);
};

const writeLocalJson = (key, value) => {
  localStorage.setItem(key, JSON.stringify(value));
};

const isIndexedDbUnavailable = (error) => error?.message === "IndexedDB is unavailable.";

const migrateSettingRecord = async (id, value) => {
  try {
    await runStore("settings", "readwrite", (store) => store.put({ id, value }));
  } catch (error) {
    console.error(`Unable to migrate the saved ${id} setting to IndexedDB.`, error);
  }
};

const cacheSettingBestEffort = async (id, value, legacyKey) => {
  try {
    await runStore("settings", "readwrite", (store) => store.put({ id, value }));
  } catch (error) {
    console.error(`Supabase save succeeded, but IndexedDB cache update failed for ${id}.`, error);
  }

  try {
    writeLocalJson(legacyKey, value);
  } catch (error) {
    console.error(`Supabase save succeeded, but localStorage cache update failed for ${legacyKey}.`, error);
  }
};

const validateSchedule = (schedule) => {
  if (schedule === null || schedule === undefined) return null;
  if (!schedule || typeof schedule !== "object" || Array.isArray(schedule)) {
    throw new Error("The saved operating schedule is invalid.");
  }

  const normalized = {};
  WEEKDAYS.slice(1).concat(WEEKDAYS[0]).forEach((day) => {
    const entry = schedule[day];
    if (!entry || typeof entry.enabled !== "boolean") {
      throw new Error(`The saved operating schedule for ${day} is invalid.`);
    }
    normalized[day] = {
      enabled: entry.enabled,
      opening: typeof entry.opening === "string" ? entry.opening : "",
      closing: typeof entry.closing === "string" ? entry.closing : "",
    };
  });
  return normalized;
};

const getClockParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: STORE_TIME_ZONE,
    weekday: "long",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
};

const timeToMinutes = (time) => {
  if (!/^\d{2}:\d{2}$/.test(time || "")) return null;
  const [hours, minutes] = time.split(":").map(Number);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
};

const getScheduledStatus = (schedule, date = new Date(), closure = null) => {
  if (closure) {
    if (closure.is_closed) return "closed";
    const opening = timeToMinutes(formatDatabaseTime(closure.opening_time));
    const closing = timeToMinutes(formatDatabaseTime(closure.closing_time));
    const clock = getClockParts(date);
    const current = Number(clock.hour) * 60 + Number(clock.minute);
    if (opening === null || closing === null) return "closed";
    return closing > opening && current >= opening && current < closing ? "open" : "closed";
  }
  if (!schedule) return "closed";
  const clock = getClockParts(date);
  const entry = schedule[clock.weekday];
  if (!entry?.enabled) return "closed";
  const opening = timeToMinutes(entry.opening);
  const closing = timeToMinutes(entry.closing);
  const current = Number(clock.hour) * 60 + Number(clock.minute);
  return opening !== null && closing !== null && closing > opening && current >= opening && current < closing
    ? "open"
    : "closed";
};

const getNextScheduledTransition = (schedule, scheduledStatus, date = new Date(), closure = null) => {
  if (closure) {
    if (closure.is_closed) return null;
    const clock = getClockParts(date);
    const opening = formatDatabaseTime(closure.opening_time);
    const closing = formatDatabaseTime(closure.closing_time);
    const transitionTime = scheduledStatus === "open" ? closing : opening;
    const minutes = timeToMinutes(transitionTime);
    const currentMinutes = Number(clock.hour) * 60 + Number(clock.minute);
    if (minutes === null || minutes <= currentMinutes) return null;
    return {
      action: scheduledStatus === "open" ? "close" : "open",
      date: getStoreDate(date),
      day: clock.weekday,
      time: transitionTime,
    };
  }
  if (!schedule) return null;
  const clock = getClockParts(date);
  const currentMinutes = Number(clock.hour) * 60 + Number(clock.minute);
  const action = scheduledStatus === "open" ? "close" : "open";
  const [year, month, day] = [Number(clock.year), Number(clock.month), Number(clock.day)];

  for (let offset = 0; offset <= 7; offset += 1) {
    const targetDate = new Date(Date.UTC(year, month - 1, day + offset));
    const weekday = WEEKDAYS[targetDate.getUTCDay()];
    const entry = schedule[weekday];
    if (!entry?.enabled) continue;

    const time = action === "open" ? entry.opening : entry.closing;
    const minutes = timeToMinutes(time);
    if (minutes === null || (offset === 0 && minutes <= currentMinutes)) continue;

    const dateKey = [
      targetDate.getUTCFullYear(),
      String(targetDate.getUTCMonth() + 1).padStart(2, "0"),
      String(targetDate.getUTCDate()).padStart(2, "0"),
    ].join("-");
    return { action, date: dateKey, day: weekday, time };
  }
  return null;
};

const normalizeAvailability = (value) => {
  if (value === "open" || value === "closed") return { mode: "manual", status: value };
  if (value?.mode === "manual" && (value.status === "open" || value.status === "closed")) {
    return { mode: "manual", status: value.status };
  }
  return { mode: "automatic" };
};

const emitStorageChange = (key, oldValue, newValue) => {
  let event;
  try {
    event = new StorageEvent("storage", {
      key,
      oldValue,
      newValue,
      storageArea: window.localStorage,
    });
  } catch (error) {
    console.error("Unable to construct the store-status storage event.", error);
  }

  if (event) {
    try {
      window.dispatchEvent(event);
    } catch (error) {
      console.error("Unable to dispatch the store-status storage event.", error);
    }
  }
};

const publishStoreStatus = (status) => {
  let oldValue = null;
  try {
    oldValue = localStorage.getItem(LEGACY_KEYS.status);
  } catch (error) {
    console.error("Unable to read the cached store status.", error);
  }

  try {
    localStorage.setItem(LEGACY_KEYS.status, status);
  } catch (error) {
    console.error("Unable to cache the updated store status.", error);
  }

  emitStorageChange(LEGACY_KEYS.status, oldValue, status);
  try {
    window.dispatchEvent(new CustomEvent("motopots-store-status-updated", { detail: { status } }));
  } catch (error) {
    console.error("Unable to dispatch the store-status update event.", error);
  }
};

export const readScheduleWithSource = async () => {
  try {
    return { schedule: await getSupabaseSchedule(), source: "supabase", error: null };
  } catch (error) {
    console.error("Unable to read operating hours from Supabase.", error);
    try {
      return { schedule: await readLocalSchedule(), source: "local-fallback", error };
    } catch (fallbackError) {
      if (isIndexedDbUnavailable(fallbackError)) {
        return { schedule: null, source: "unavailable", error };
      }
      throw error;
    }
  }
};

export const readSchedule = async () => (await readScheduleWithSource()).schedule;

export const saveSchedule = async (schedule) => {
  const normalized = validateSchedule(schedule);
  if (!normalized) throw new Error("A weekly operating schedule is required.");

  const rows = SCHEDULE_DAYS.map((day) => ({
    day_of_week: day,
    is_closed: !normalized[day].enabled,
    opening_time: normalized[day].enabled ? normalized[day].opening : null,
    closing_time: normalized[day].enabled ? normalized[day].closing : null,
  }));
  const { error: databaseError } = await supabase
    .from("store_operating_hours")
    .upsert(rows, { onConflict: "day_of_week" });
  if (databaseError) throw databaseError;

  await cacheSettingBestEffort("schedule", normalized, LEGACY_KEYS.schedule);

  try {
    const availability = await readStoreAvailability();
    publishStoreStatus(availability.status);
  } catch (error) {
    console.error("Schedule saved to Supabase, but the post-save availability refresh failed.", error);
  }

  try {
    window.dispatchEvent(new CustomEvent("motopots-settings-updated", { detail: { section: "schedule" } }));
  } catch (error) {
    console.error("Schedule saved to Supabase, but the settings update event failed.", error);
  }
};

export const readStoreAvailability = async () => {
  let remoteError;
  try {
    const [schedule, settings, closure] = await Promise.all([
      getSupabaseSchedule(),
      getStoreSettings(),
      getTodaysClosure(),
    ]);
    const mode = settings?.availability_mode?.toUpperCase();
    const normalizedMode = mode === "OPEN" || mode === "CLOSED" ? "manual" : "automatic";
    const manualStatus = mode === "OPEN" ? "open" : mode === "CLOSED" ? "closed" : null;
    const scheduledStatus = getScheduledStatus(schedule, new Date(), closure);
    const status = normalizedMode === "manual" ? manualStatus : scheduledStatus;
    return {
      mode: normalizedMode,
      status,
      schedule,
      closure,
      scheduledStatus,
      nextTransition: getNextScheduledTransition(schedule, scheduledStatus, new Date(), closure),
      storeSettings: settings,
      settingsConfigured: Boolean(settings?.store_settings_id),
      source: "supabase",
      error: null,
    };
  } catch (error) {
    remoteError = error;
    console.error("Unable to read store availability from Supabase; using local settings.", error);
  }

  let savedAvailability;
  let hasDatabaseRecord = false;
  try {
    const saved = await runStore("settings", "readonly", (store) => store.get("store-status"));
    if (saved?.value !== undefined) {
      savedAvailability = normalizeAvailability(saved.value);
      hasDatabaseRecord = true;
    }
  } catch (error) {
    const legacyAvailability = readLocalJson(LEGACY_KEYS.availability);
    if (legacyAvailability !== undefined) {
      savedAvailability = normalizeAvailability(legacyAvailability);
    } else {
      const legacyStatus = localStorage.getItem(LEGACY_KEYS.status);
      if (legacyStatus === "open" || legacyStatus === "closed") {
        savedAvailability = { mode: "manual", status: legacyStatus };
      } else if (isIndexedDbUnavailable(error)) {
        savedAvailability = { mode: "automatic" };
      } else {
        throw error;
      }
    }
  }

  if (!savedAvailability) {
    const legacyAvailability = readLocalJson(LEGACY_KEYS.availability);
    const legacyStatus = localStorage.getItem(LEGACY_KEYS.status);
    savedAvailability = legacyAvailability !== undefined
      ? normalizeAvailability(legacyAvailability)
      : (legacyStatus === "open" || legacyStatus === "closed")
        ? { mode: "manual", status: legacyStatus }
        : { mode: "automatic" };
  }
  if (!hasDatabaseRecord && (savedAvailability.mode === "manual" || readLocalJson(LEGACY_KEYS.availability) !== undefined)) {
    await migrateSettingRecord("store-status", savedAvailability);
  }

  const schedule = await readSchedule();
  const scheduledStatus = getScheduledStatus(schedule);
  const status = savedAvailability.mode === "manual" ? savedAvailability.status : scheduledStatus;
  return {
    ...savedAvailability,
    status,
    schedule,
    scheduledStatus,
    nextTransition: getNextScheduledTransition(schedule, scheduledStatus),
    settingsConfigured: hasDatabaseRecord,
    source: "local-fallback",
    error: remoteError,
  };
};

export const readStoreStatus = async () => {
  try {
    return (await readStoreAvailability()).status;
  } catch (error) {
    console.error("Unable to read store availability; treating the store as closed.", error);
    return "closed";
  }
};

export const saveStoreStatus = async (status) => {
  const availability = status === "open" || status === "closed"
    ? { mode: "manual", status }
    : { mode: "automatic" };
  const mode = availability.mode === "manual"
    ? availability.status.toUpperCase()
    : "AUTO";
  const employeeId = await getCurrentOwnerEmployeeId();
  const settings = await ensureStoreSettings(employeeId, mode);
  const { error: databaseError } = await supabase
    .from("store_settings")
    .update({ availability_mode: mode, updated_by: employeeId, updated_at: new Date().toISOString() })
    .eq("store_settings_id", settings.store_settings_id);
  if (databaseError) throw databaseError;

  await cacheSettingBestEffort("store-status", availability, LEGACY_KEYS.availability);

  let actualStatus = availability.mode === "manual" ? availability.status : "closed";
  try {
    const schedule = await readSchedule();
    actualStatus = availability.mode === "manual"
      ? availability.status
      : getScheduledStatus(schedule);
  } catch (error) {
    console.error("Store availability saved to Supabase, but the post-save schedule refresh failed.", error);
  }

  try {
    publishStoreStatus(actualStatus);
  } catch (error) {
    console.error("Store availability saved to Supabase, but local status publication failed.", error);
  }

  try {
    window.dispatchEvent(new CustomEvent("motopots-settings-updated", { detail: { section: "availability" } }));
  } catch (error) {
    console.error("Store availability saved to Supabase, but the settings update event failed.", error);
  }
};

const readCollection = async (storeName, legacyKey) => {
  try {
    const saved = await runStore(storeName, "readonly", (store) => store.getAll());
    if (saved?.length) return saved;
    const legacy = readLocalJson(legacyKey);
    if (Array.isArray(legacy) && legacy.length) {
      await saveCollection(storeName, legacyKey, legacy);
      return legacy;
    }
    return [];
  } catch (error) {
    const legacy = readLocalJson(legacyKey);
    if (Array.isArray(legacy)) return legacy;
    if (isIndexedDbUnavailable(error)) return [];
    throw error;
  }
};

const saveCollection = async (storeName, legacyKey, records) => {
  try {
    await runStore(storeName, "readwrite", (store) => {
      store.clear();
      records.forEach((record) => store.put(record));
    });
    writeLocalJson(legacyKey, records);
  } catch (databaseError) {
    try {
      writeLocalJson(legacyKey, records);
    } catch (storageError) {
      throw new Error(
        `Unable to save ${storeName}: ${storageError.message || databaseError.message}`,
        { cause: storageError },
      );
    }
  }
};

export const readEmployees = () => readCollection("employees", LEGACY_KEYS.employees);
export const saveEmployees = (employees) => saveCollection("employees", LEGACY_KEYS.employees, employees);
export const readShifts = () => readCollection("shifts", LEGACY_KEYS.shifts);
export const saveShifts = (shifts) => saveCollection("shifts", LEGACY_KEYS.shifts, shifts);

export const saveEmployeeSchedule = async (employees, shifts) => {
  try {
    const database = await openAdminDatabase();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(["employees", "shifts"], "readwrite");
      const employeeStore = transaction.objectStore("employees");
      const shiftStore = transaction.objectStore("shifts");
      employeeStore.clear();
      shiftStore.clear();
      employees.forEach((employee) => employeeStore.put(employee));
      shifts.forEach((shift) => shiftStore.put(shift));
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => {
        database.close();
        reject(transaction.error || new Error("Unable to update employee records."));
      };
      transaction.onabort = () => {
        database.close();
        reject(transaction.error || new Error("The employee update was aborted."));
      };
    });
    writeLocalJson(LEGACY_KEYS.employees, employees);
    writeLocalJson(LEGACY_KEYS.shifts, shifts);
  } catch (databaseError) {
    try {
      writeLocalJson(LEGACY_KEYS.employees, employees);
      writeLocalJson(LEGACY_KEYS.shifts, shifts);
    } catch (storageError) {
      throw new Error(
        `Unable to update employee records: ${storageError.message || databaseError.message}`,
        { cause: storageError },
      );
    }
  }
};
