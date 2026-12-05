const LOCAL_DEVELOPMENT_ORIGIN = "http://localhost:5174";
const LOCAL_VITE_ORIGIN = "http://localhost:5175";

const ALLOWED_HEADERS =
  "authorization, apikey, content-type, x-client-info, x-supabase-api-version";
const ALLOWED_METHODS = "POST, OPTIONS";

export const getAllowedOrigins = (configuredOrigins?: string | null) => {
  const origins = new Set(
    (configuredOrigins ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  origins.add(LOCAL_DEVELOPMENT_ORIGIN);
  origins.add(LOCAL_VITE_ORIGIN);
  return [...origins];
};

export const isOriginAllowed = (
  request: Request,
  allowedOrigins: string[],
) => {
  const origin = request.headers.get("origin");
  return !origin || allowedOrigins.includes(origin);
};

export const getCorsHeaders = (
  request: Request,
  allowedOrigins: string[],
  baseHeaders: Record<string, string> = {},
) => {
  const origin = request.headers.get("origin");
  return {
    ...baseHeaders,
    ...(origin && allowedOrigins.includes(origin)
      ? { "access-control-allow-origin": origin }
      : {}),
    "access-control-allow-headers": ALLOWED_HEADERS,
    "access-control-allow-methods": ALLOWED_METHODS,
    vary: "Origin",
  };
};

export const createCorsPreflightResponse = (
  request: Request,
  allowedOrigins: string[],
  baseHeaders: Record<string, string> = {},
) => {
  if (request.method !== "OPTIONS") return null;

  return new Response(null, {
    status: 204,
    headers: getCorsHeaders(request, allowedOrigins, baseHeaders),
  });
};

export const createCorsJsonResponder = (
  allowedOrigins: string[],
  baseHeaders: Record<string, string> = {},
) => (
  request: Request,
  status: number,
  body: Record<string, unknown>,
) => new Response(JSON.stringify(body), {
  status,
  headers: getCorsHeaders(request, allowedOrigins, baseHeaders),
});
