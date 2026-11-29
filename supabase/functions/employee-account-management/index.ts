import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MAX_BODY_BYTES = 12 * 1024;
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const PASSWORD_MIN_LENGTH = 8;

const getRequiredEnv = (name: string) => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const getNamedSupabaseKey = (jsonName: string, legacyName: string) => {
  const jsonValue = Deno.env.get(jsonName)?.trim();
  if (jsonValue) {
    const keys = JSON.parse(jsonValue) as Record<string, unknown>;
    if (typeof keys.default === "string" && keys.default.trim())
      return keys.default.trim();
  }
  const legacyValue = Deno.env.get(legacyName)?.trim();
  if (legacyValue) return legacyValue;
  throw new Error(`Missing ${jsonName} or ${legacyName} configuration.`);
};

const supabaseUrl = getRequiredEnv("SUPABASE_URL");
const serviceRoleKey = getNamedSupabaseKey(
  "SUPABASE_SECRET_KEYS",
  "SUPABASE_SERVICE_ROLE_KEY",
);
const publishableKey = getNamedSupabaseKey(
  "SUPABASE_PUBLISHABLE_KEYS",
  "SUPABASE_ANON_KEY",
);
const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const authClient = createClient(supabaseUrl, publishableKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};
const respond = (
  request: Request,
  status: number,
  body: Record<string, unknown>,
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...jsonHeaders,
      "access-control-allow-origin": request.headers.get("origin") || "*",
      "access-control-allow-headers":
        "authorization, apikey, content-type, x-client-info",
      "access-control-allow-methods": "POST, OPTIONS",
    },
  });

const readBody = async (request: Request) => {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_BODY_BYTES) return null;
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return null;
  try {
    const parsed = JSON.parse(body);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
};

const normalizeUsername = (value: unknown) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";
const validPassword = (value: unknown) =>
  typeof value === "string" &&
  value.length >= PASSWORD_MIN_LENGTH &&
  value.length <= 1024 &&
  /[A-Za-z]/.test(value) &&
  /\d/.test(value);

type EmployeeRecord = {
  employee_id: string | number;
  auth_user_id: string;
  username: string;
  status: string;
  role_id: string | number;
};
type Account = EmployeeRecord & {
  role: string;
  name: string;
  isCurrentUser: boolean;
};

async function getEmployee(authUserId: string) {
  const { data: employee, error } = await adminClient
    .from("employee")
    .select("employee_id, auth_user_id, username, status, role_id")
    .eq("auth_user_id", authUserId)
    .maybeSingle();
  if (error || !employee || employee.status !== "active")
    throw new Error("The employee account could not be verified.");
  const { data: roleRecord, error: roleError } = await adminClient
    .from("role")
    .select("role_name")
    .eq("role_id", employee.role_id)
    .maybeSingle();
  if (roleError || !roleRecord?.role_name)
    throw new Error("The employee role could not be verified.");
  const role = String(roleRecord.role_name).trim().toLowerCase();
  if (role !== "owner" && role !== "staff")
    throw new Error("The employee role is not authorized.");
  return { employee: employee as EmployeeRecord, role };
}

async function getAccount(
  employee: EmployeeRecord,
  role: string,
  currentAuthUserId: string,
): Promise<Account> {
  const { data } = await adminClient.auth.admin.getUserById(
    employee.auth_user_id,
  );
  const metadata = data.user?.user_metadata || {};
  return {
    ...employee,
    role,
    name: String(
      metadata.name ||
        metadata.full_name ||
        data.user?.email ||
        employee.username,
    ),
    isCurrentUser: employee.auth_user_id === currentAuthUserId,
  };
}

async function getTarget(
  actor: { employee: EmployeeRecord; role: string },
  targetValue: unknown,
) {
  const targetId = String(targetValue || "");
  if (!targetId) throw new Error("A target account is required.");
  const { data: target, error } = await adminClient
    .from("employee")
    .select("employee_id, auth_user_id, username, status, role_id")
    .eq("employee_id", targetId)
    .maybeSingle();
  if (error || !target || target.status !== "active")
    throw new Error("The target account could not be found.");
  const { data: targetRole, error: roleError } = await adminClient
    .from("role")
    .select("role_name")
    .eq("role_id", target.role_id)
    .maybeSingle();
  if (roleError || !targetRole?.role_name)
    throw new Error("The target role could not be verified.");
  const role = String(targetRole.role_name).trim().toLowerCase();
  const isSelf = target.auth_user_id === actor.employee.auth_user_id;
  if (!isSelf && actor.role !== "owner")
    throw new Error("Staff may only manage their own account.");
  if (role === "owner" && !isSelf)
    throw new Error("Owner credentials cannot be managed by another account.");
  if (role !== "owner" && role !== "staff")
    throw new Error("The target role is not authorized.");
  return { employee: target as EmployeeRecord, role, isSelf };
}

async function listAccounts(
  actor: { employee: EmployeeRecord; role: string },
  authUserId: string,
) {
  if (actor.role === "staff")
    return [await getAccount(actor.employee, actor.role, authUserId)];
  const { data, error } = await adminClient
    .from("employee")
    .select("employee_id, auth_user_id, username, status, role_id")
    .eq("status", "active")
    .order("employee_id");
  if (error) throw new Error("Employee accounts could not be loaded.");
  return Promise.all(
    (data as EmployeeRecord[]).map(async (employee) => {
      const { data: roleRecord } = await adminClient
        .from("role")
        .select("role_name")
        .eq("role_id", employee.role_id)
        .maybeSingle();
      return getAccount(
        employee,
        String(roleRecord?.role_name || "")
          .trim()
          .toLowerCase(),
        authUserId,
      );
    }),
  );
}

async function handle(request: Request) {
  if (request.method === "OPTIONS") return respond(request, 204, {});
  if (request.method !== "POST")
    return respond(request, 405, { error: "Method not allowed." });
  const token = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");
  if (!token)
    return respond(request, 401, { error: "Authentication is required." });

  try {
    const { data: authData, error: authError } =
      await adminClient.auth.getUser(token);
    if (authError || !authData.user)
      return respond(request, 401, {
        error: "Your session is invalid or expired.",
      });
    const actor = await getEmployee(authData.user.id);
    const payload = await readBody(request);
    if (!payload) return respond(request, 400, { error: "Invalid request." });
    const action = payload.action;

    if (action === "list")
      return respond(request, 200, {
        success: true,
        accounts: await listAccounts(actor, authData.user.id),
      });

    const target = await getTarget(actor, payload.targetEmployeeId);
    if (action === "update-username") {
      const username = normalizeUsername(payload.username);
      if (!USERNAME_PATTERN.test(username))
        return respond(request, 400, {
          error:
            "Username must be 3–64 characters and use only letters, numbers, dots, underscores, or hyphens.",
        });
      const { data: duplicate, error: duplicateError } = await adminClient
        .from("employee")
        .select("employee_id")
        .ilike("username", username)
        .neq("employee_id", String(target.employee.employee_id))
        .maybeSingle();
      if (duplicateError)
        return respond(request, 503, {
          error: "Username availability could not be verified.",
        });
      if (duplicate)
        return respond(request, 409, {
          error: "That username is already in use.",
        });
      const { error } = await adminClient
        .from("employee")
        .update({ username })
        .eq("employee_id", target.employee.employee_id);
      if (error)
        return respond(request, 409, {
          error: "That username could not be saved.",
        });
      return respond(request, 200, {
        success: true,
        account: await getAccount(
          { ...target.employee, username },
          target.role,
          authData.user.id,
        ),
      });
    }

    if (action === "change-password" || action === "reset-staff-password") {
      if (!validPassword(payload.password))
        return respond(request, 400, {
          error:
            "Password must be at least 8 characters and contain at least one letter and one number.",
        });
      if (action === "change-password" && !target.isSelf)
        return respond(request, 403, {
          error: "You may only change your own password.",
        });
      if (
        action === "reset-staff-password" &&
        (actor.role !== "owner" || target.role !== "staff")
      )
        return respond(request, 403, {
          error: "Only the Owner can reset staff passwords.",
        });
      const { data: authUser, error: authUserError } =
        await adminClient.auth.admin.getUserById(target.employee.auth_user_id);
      if (authUserError || !authUser.user?.email)
        return respond(request, 503, {
          error: "The account email could not be verified.",
        });
      if (action === "change-password") {
        const { data: verified, error: verifyError } =
          await authClient.auth.signInWithPassword({
            email: authUser.user.email,
            password: String(payload.currentPassword || ""),
          });
        if (verifyError || !verified.session)
          return respond(request, 401, {
            error: "The current password is incorrect.",
          });
      }
      const { error } = await adminClient.auth.admin.updateUserById(
        target.employee.auth_user_id,
        { password: String(payload.password) },
      );
      if (error)
        return respond(request, 400, {
          error: "The password could not be updated.",
        });
      return respond(request, 200, { success: true });
    }

    return respond(request, 400, { error: "Unsupported account action." });
  } catch (error) {
    return respond(request, 403, {
      error:
        error instanceof Error
          ? error.message
          : "The account operation was not authorized.",
    });
  }
}

Deno.serve(handle);
