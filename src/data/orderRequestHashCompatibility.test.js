import { describe, expect, it } from "vitest";
import fs from "node:fs";

const migration = fs.readFileSync(new URL("../../supabase/migrations/20261201000001_delivery_location_validation.sql", import.meta.url), "utf8");

const acceptsLegacyHash = ({ orderType, label, landmark, existingHash, requestHash, legacyHash }) => (
  existingHash === requestHash || (
    orderType === "Delivery" &&
    !String(label || "").trim() &&
    !String(landmark || "").trim() &&
    existingHash === legacyHash
  )
);

describe("delivery request-hash migration compatibility", () => {
  it("adds label and landmark while retaining the legacy hash inputs", () => {
    expect(migration).toContain("v_legacy_request_hash := md5(jsonb_build_object(");
    expect(migration).toContain("'label', p_request->'deliveryAddress'->>'label'");
    expect(migration).toContain("'landmark', p_request->'deliveryAddress'->>'landmark'");
    expect(migration).toContain("and v_existing.client_submission_hash = v_legacy_request_hash");
  });

  it("accepts a legacy hash only when both new fields are blank", () => {
    const legacy = { orderType: "Delivery", existingHash: "legacy", requestHash: "new", legacyHash: "legacy" };

    expect(acceptsLegacyHash({ ...legacy, label: "", landmark: "" })).toBe(true);
    expect(acceptsLegacyHash({ ...legacy, label: "Home", landmark: "" })).toBe(false);
    expect(acceptsLegacyHash({ ...legacy, label: "", landmark: "Near plaza" })).toBe(false);
    expect(acceptsLegacyHash({ ...legacy, label: "  ", landmark: "\t" })).toBe(true);
  });

  it("does not use the legacy fallback for non-Delivery requests", () => {
    expect(acceptsLegacyHash({
      orderType: "Pickup",
      label: "",
      landmark: "",
      existingHash: "legacy",
      requestHash: "new",
      legacyHash: "legacy",
    })).toBe(false);
  });
});
