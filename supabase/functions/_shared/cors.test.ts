import { describe, expect, it } from "vitest";
import {
  createCorsJsonResponder,
  createCorsPreflightResponse,
  getAllowedOrigins,
  isOriginAllowed,
} from "./cors";

describe("Edge Function CORS", () => {
  const jsonHeaders = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };

  it("adds the exact local development origin without replacing configured origins", () => {
    expect(getAllowedOrigins("https://motopots.example, https://admin.example"))
      .toEqual([
        "https://motopots.example",
        "https://admin.example",
        "http://localhost:5174",
        "http://localhost:5175",
      ]);
  });

  it("does not allow arbitrary origins", () => {
    const request = new Request("https://supabase.example/functions/v1/test", {
      headers: { origin: "https://untrusted.example" },
    });

    const respond = createCorsJsonResponder(
      getAllowedOrigins(""),
      jsonHeaders,
    );
    const response = respond(request, 403, { error: "Origin is not allowed." });

    expect(isOriginAllowed(request, getAllowedOrigins(""))).toBe(false);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it.each([
    ["http://localhost:5174"],
    ["http://localhost:5175"],
  ])("returns CORS headers for OPTIONS and POST from %s", (origin) => {
    const allowedOrigins = getAllowedOrigins("");
    const request = new Request("https://supabase.example/functions/v1/test", {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "apikey,content-type",
      },
    });
    const response = createCorsPreflightResponse(
      request,
      allowedOrigins,
      jsonHeaders,
    );

    expect(response?.status).toBe(204);
    expect(response?.body).toBeNull();
    expect(isOriginAllowed(request, allowedOrigins)).toBe(true);
    expect(response?.headers.get("access-control-allow-origin")).toBe(origin);
    expect(response?.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(response?.headers.get("access-control-allow-headers")).toContain("apikey");
    expect(response?.headers.get("access-control-allow-headers")).toContain("x-supabase-api-version");
    expect(response?.headers.get("access-control-allow-origin")).not.toBe("*");
  });

  it.each([
    ["http://localhost:5174"],
    ["http://localhost:5175"],
  ])("regresses a missing allowlist on employee-login POST responses from %s", (origin) => {
    const allowedOrigins = getAllowedOrigins("");
    const respond = createCorsJsonResponder(allowedOrigins, jsonHeaders);
    const request = new Request("https://supabase.example/functions/v1/test", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: "{}",
    });

    for (const status of [200, 400, 401, 403, 429, 500, 503]) {
      const response = respond(request, status, { success: status === 200 });
      expect(response.status).toBe(status);
      expect(response.headers.get("access-control-allow-origin")).toBe(origin);
      expect(response.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
      expect(response.headers.get("access-control-allow-headers")).toContain("apikey");
      expect(response.headers.get("access-control-allow-origin")).not.toBe("*");
    }
  });
});
