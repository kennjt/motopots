import { customerSupabase } from "../utils/customerSupabase";
import { emptyAddress, normalizeAddress } from "./addressStorage";

export const CUSTOMER_ADDRESS_ID = "customer-delivery-address";

const ADDRESS_FIELDS = [
  "regionCode",
  "region",
  "provinceCode",
  "province",
  "cityCode",
  "city",
  "barangayCode",
  "barangay",
  "street",
  "houseNumber",
  "subdivision",
  "landmark",
  "postalCode",
  "label",
];

export function parseCustomerDeliveryAddress(value) {
  if (typeof value !== "string" || !value.trim()) {
    return { address: null, legacyText: "" };
  }

  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        address: { ...normalizeAddress(parsed), isPsgcVerified: true },
        legacyText: "",
      };
    }
  } catch {
    // Existing legacy values are intentionally preserved as plain text.
  }

  return { address: null, legacyText: value };
}

export function serializeCustomerDeliveryAddress(address) {
  const normalized = normalizeAddress(address);
  return JSON.stringify(
    Object.fromEntries(ADDRESS_FIELDS.map((field) => [field, normalized[field] ?? ""])),
  );
}

export function makeCustomerAddress(value) {
  const parsed = parseCustomerDeliveryAddress(value);
  return parsed.address
    ? { ...emptyAddress, ...parsed.address, id: CUSTOMER_ADDRESS_ID, isDefault: true }
    : null;
}

function getFunctionErrorMessage(error, fallback) {
  return error?.context?.error || error?.message || fallback;
}

export async function saveCustomerDeliveryAddress(address, expectedDeliveryAddress) {
  const { data, error } = await customerSupabase.functions.invoke(
    "customer-address-management",
    {
      body: {
        action: "save_address",
        address,
        expectedDeliveryAddress,
      },
    },
  );

  if (error) {
    const requestError = new Error(
      getFunctionErrorMessage(error, "The delivery address could not be saved."),
    );
    requestError.status = error.context?.status;
    throw requestError;
  }

  if (!data?.success || !data.address) {
    throw new Error(data?.error || "The delivery address could not be saved.");
  }

  return normalizeAddress(data.address);
}
