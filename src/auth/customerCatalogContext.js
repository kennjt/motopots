import { createContext, useContext } from "react";

export const CustomerCatalogContext = createContext(null);

export function useCustomerCatalog() {
  const context = useContext(CustomerCatalogContext);
  if (!context) {
    throw new Error("useCustomerCatalog must be used within CustomerCatalogProvider.");
  }
  return context;
}
