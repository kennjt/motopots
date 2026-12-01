import { describe, expect, it } from "vitest";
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
    city: municipality?.name,
    barangayCode,
    barangay: barangay?.name,
    houseNumber: "12",
    street: "Main Street",
    label: "Home",
    isPsgcVerified: true,
  };
};

describe("delivery location restrictions", () => {
  it("exposes exactly the approved municipalities", () => {
    expect(DELIVERY_MUNICIPALITIES.map((item) => item.name)).toEqual(["Sipocot", "Lupi", "Libmanan"]);
  });

  it("accepts official barangay relationships for every municipality", () => {
    expect(DELIVERY_MUNICIPALITIES.map((item) => item.barangays.length)).toEqual([46, 38, 75]);
    for (const municipality of DELIVERY_MUNICIPALITIES) {
      expect(municipality.barangays.length).toBeGreaterThan(0);
      expect(isSupportedDeliveryAddress(makeAddress(municipality.code, municipality.barangays[0].code))).toBe(true);
    }
  });

  it("rejects a barangay code from another municipality", () => {
    const sipocot = DELIVERY_MUNICIPALITIES[0];
    const lupi = DELIVERY_MUNICIPALITIES[1];
    const address = makeAddress(sipocot.code, lupi.barangays[0].code);
    expect(isSupportedDeliveryAddress(address)).toBe(false);
  });

  it("requires the fixed region, province, and required details", () => {
    const address = makeAddress("0501734000", "0501734001");
    expect(isSupportedDeliveryAddress({ ...address, provinceCode: "" })).toBe(false);
    expect(isSupportedDeliveryAddress({ ...address, houseNumber: "" })).toBe(false);
    expect(isSupportedDeliveryAddress({ ...address, label: "" })).toBe(false);
  });

  it("rejects a legacy address without an explicit PSGC verification marker", () => {
    const address = makeAddress("0501734000", "0501734001");
    expect(isSupportedDeliveryAddress({ ...address, isPsgcVerified: false })).toBe(false);
  });

  it("rejects an address with matching names but missing PSGC codes", () => {
    const address = makeAddress("0501734000", "0501734001");
    expect(isSupportedDeliveryAddress({
      ...address,
      regionCode: "",
      provinceCode: "",
      cityCode: "",
      barangayCode: "",
      isPsgcVerified: false,
    })).toBe(false);
  });
});
