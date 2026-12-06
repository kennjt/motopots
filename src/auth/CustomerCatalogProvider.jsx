import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { loadPublicCatalog } from "../data/catalogService";
import { CustomerCatalogContext } from "./customerCatalogContext";

function isCatalogRoute(pathname) {
  return pathname === "/" || pathname === "/register" || pathname === "/customer" || pathname.startsWith("/customer/");
}

export function CustomerCatalogProvider({ children }) {
  const { pathname } = useLocation();
  const [catalogItems, setCatalogItems] = useState([]);
  const [catalogCategories, setCatalogCategories] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const attemptedLoad = useRef(false);
  const requestId = useRef(0);

  const loadCatalog = useCallback(async () => {
    attemptedLoad.current = true;
    const currentRequest = ++requestId.current;
    setCatalogLoading(catalogItems.length === 0);
    setCatalogError("");

    try {
      const catalog = await loadPublicCatalog();
      if (requestId.current !== currentRequest) return;
      setCatalogItems(catalog.items);
      setCatalogCategories(catalog.categories);
    } catch (error) {
      if (requestId.current !== currentRequest) return;
      setCatalogError(error instanceof Error ? error.message : "Unable to load the menu.");
    } finally {
      if (requestId.current === currentRequest) setCatalogLoading(false);
    }
  }, [catalogItems.length]);

  useEffect(() => {
    if (!isCatalogRoute(pathname) || attemptedLoad.current) return;
    void loadCatalog();
  }, [loadCatalog, pathname]);

  const value = useMemo(
    () => ({
      catalogItems,
      catalogCategories,
      catalogLoading,
      catalogError,
      loadCatalog,
    }),
    [catalogCategories, catalogError, catalogItems, catalogLoading, loadCatalog],
  );

  return (
    <CustomerCatalogContext.Provider value={value}>
      {children}
    </CustomerCatalogContext.Provider>
  );
}
