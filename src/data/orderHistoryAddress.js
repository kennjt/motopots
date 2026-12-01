const REQUIRED_STRUCTURED_FIELDS = [
  "label",
  "houseNumber",
  "street",
  "barangay",
  "barangayCode",
  "city",
  "cityCode",
  "province",
  "provinceCode",
  "region",
  "regionCode",
];

const STRUCTURED_FIELDS = [
  ...REQUIRED_STRUCTURED_FIELDS,
  "subdivision",
  "landmark",
  "postalCode",
];

const hasText = (value) => typeof value === "string" && value.trim() !== "";

function isStructuredAddressSnapshot(value) {
  return Boolean(
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    REQUIRED_STRUCTURED_FIELDS.every((field) => hasText(value[field])),
  );
}

export function getOrderHistoryDeliveryAddress(deliveryAddress) {
  if (!deliveryAddress || typeof deliveryAddress !== "object" || Array.isArray(deliveryAddress)) return null;

  const snapshot = deliveryAddress.addressDetails;
  if (!isStructuredAddressSnapshot(snapshot)) return deliveryAddress;

  return STRUCTURED_FIELDS.reduce((address, field) => {
    const value = snapshot[field];
    if (value !== undefined && value !== null && value !== "") address[field] = value;
    return address;
  }, { ...deliveryAddress });
}
