import { describe, expect, it } from "vitest";
import { normalizeAddress } from "./addressStorage";

describe("saved address normalization", () => {
  it("preserves legacy location names and does not generate PSGC codes", () => {
    const legacy = normalizeAddress({
      id: "legacy-1",
      region: "Region V (Bicol Region)",
      province: "Camarines Sur",
      city: "Sipocot",
      barangay: "Aldezar",
      houseNumber: "12",
      street: "Main Street",
      label: "Home",
    });

    expect(legacy.id).toBe("legacy-1");
    expect(legacy.city).toBe("Sipocot");
    expect(legacy.barangay).toBe("Aldezar");
    expect(legacy.regionCode).toBe("");
    expect(legacy.provinceCode).toBe("");
    expect(legacy.cityCode).toBe("");
    expect(legacy.barangayCode).toBe("");
    expect(legacy.isPsgcVerified).toBe(false);
  });
});
