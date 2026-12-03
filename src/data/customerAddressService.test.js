import { describe, expect, it, vi } from "vitest";
const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("../utils/customerSupabase", () => ({
  customerSupabase: { functions: { invoke: mockInvoke } },
}));
import {
  makeCustomerAddress,
  parseCustomerDeliveryAddress,
  saveCustomerDeliveryAddress,
  serializeCustomerDeliveryAddress,
} from "./customerAddressService";
import {
  DELIVERY_MUNICIPALITIES,
  DELIVERY_PROVINCE,
  DELIVERY_REGION,
  getBarangay,
  isSupportedDeliveryAddress,
} from "./deliveryLocations";

const makeAddress = (municipalityCode, barangayCode) => {
  const municipality = DELIVERY_MUNICIPALITIES.find((item) => item.code === municipalityCode);
  const barangay = getBarangay(municipalityCode, barangayCode);
  return {
    regionCode: DELIVERY_REGION.code,
    region: DELIVERY_REGION.name,
    provinceCode: DELIVERY_PROVINCE.code,
    province: DELIVERY_PROVINCE.name,
    cityCode: municipalityCode,
    city: municipality.name,
    barangayCode,
    barangay: barangay.name,
    houseNumber: "12",
    street: "Main Street",
    subdivision: "Village",
    landmark: "Near the market",
    postalCode: "4418",
    label: "Home",
    isPsgcVerified: true,
  };
};

describe("customer address serialization", () => {
  it("round-trips the canonical structured address without exposing JSON as display text", () => {
    const address = makeAddress("0501734000", "0501734001");
    const parsed = parseCustomerDeliveryAddress(serializeCustomerDeliveryAddress(address));

    expect(parsed.legacyText).toBe("");
    expect(parsed.address).toMatchObject(address);
    expect(makeCustomerAddress(serializeCustomerDeliveryAddress(address))).toMatchObject(address);
  });

  it("preserves legacy plain text as a fallback", () => {
    expect(parseCustomerDeliveryAddress("12 Main Street, Sipocot")).toEqual({
      address: null,
      legacyText: "12 Main Street, Sipocot",
    });
    expect(parseCustomerDeliveryAddress("not raw JSON shown to users").address).toBeNull();
  });

  it("accepts every supported municipality and rejects cross-municipality barangays", () => {
    for (const municipality of DELIVERY_MUNICIPALITIES) {
      const address = makeAddress(municipality.code, municipality.barangays[0].code);
      expect(isSupportedDeliveryAddress(address)).toBe(true);
    }

    const invalid = {
      ...makeAddress("0501734000", "0501734001"),
      barangayCode: "0501719001",
      barangay: "Alleomar",
    };
    expect(isSupportedDeliveryAddress(invalid)).toBe(false);
  });

  it("requires the structured location and address fields", () => {
    const address = makeAddress("0501718000", "0501718001");
    expect(isSupportedDeliveryAddress({ ...address, barangayCode: "" })).toBe(false);
    expect(isSupportedDeliveryAddress({ ...address, houseNumber: "" })).toBe(false);
    expect(isSupportedDeliveryAddress({ ...address, street: "" })).toBe(false);
    expect(isSupportedDeliveryAddress({ ...address, provinceCode: "" })).toBe(false);
  });

  it("sends the database version so a stale draft cannot overwrite a newer value", async () => {
    const address = makeAddress("0501734000", "0501734001");
    mockInvoke.mockResolvedValueOnce({ data: { success: true, address }, error: null });

    await saveCustomerDeliveryAddress(address, "old-serialized-address");

    expect(mockInvoke).toHaveBeenCalledWith("customer-address-management", {
      body: expect.objectContaining({
        action: "save_address",
        expectedDeliveryAddress: "old-serialized-address",
        address,
      }),
    });
  });

  it("surfaces a server conflict instead of pretending a stale save succeeded", async () => {
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: { message: "conflict", context: { status: 409, error: "This address was changed elsewhere." } },
    });

    await expect(saveCustomerDeliveryAddress(makeAddress("0501719000", "0501719001"), "stale"))
      .rejects.toMatchObject({ status: 409, message: "This address was changed elsewhere." });
  });
});
