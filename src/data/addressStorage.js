export const emptyAddress = {
  regionCode: "",
  region: "",
  isPsgcVerified: false,
  provinceCode: "",
  province: "",
  isIndependent: false,
  cityCode: "",
  city: "",
  barangayCode: "",
  barangay: "",
  street: "",
  houseNumber: "",
  subdivision: "",
  landmark: "",
  postalCode: "",
  label: "Home",
  isDefault: false,
};

export function normalizeAddress(address) {
  const location = { ...(address || {}) };
  delete location.fullName;
  delete location.phone;
  return {
    ...emptyAddress,
    ...location,
  };
}

export function formatAddress(address) {
  if (!address) return "";
  return [address.houseNumber, address.street, address.subdivision, address.barangay, address.city, address.province, address.region, address.postalCode]
    .filter(Boolean)
    .join(", ");
}
