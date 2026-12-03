import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import Menu from "./components/menu/menu";
import CustomerNavbar from "./components/customer/customernavbar";
import CustomerCartPage from "./components/orders/CustomerCartPage";
import CustomerFavoritesPage from "./components/customer/CustomerFavoritesPage";
import MyOrder from "./components/orders/MyOrder";
import ProfileSettings from "./components/customer/profile";
import Checkout from "./components/orders/Checkout";
import FAQ from "./components/landing/faq";
import Footer from "./components/common/footer";
import { formatMoney } from "./data/menuData";
import {
  getCatalogInventoryAvailabilityError,
  isCatalogItemAvailableForQuantity,
  loadPublicCatalog,
  makeCatalogCartItem,
} from "./data/catalogService";
import { readStoreStatus, readSchedule } from "./data/adminSettingsStorage";
import {
  ORDERS_STORAGE_KEY,
  ORDERS_UPDATED_EVENT,
  formatOrderId,
  readOrders,
  recordOrderStatus,
  saveOrders,
} from "./data/orderStorage";
import { uploadPaymentProof } from "./data/paymentProofStorage";
import {
  clearOrderSubmissionProofPath,
  clearOrderSubmissionAttempt,
  getOrCreateOrderSubmissionAttempt,
  loadCustomerOrders,
  setOrderSubmissionProofPath,
  submitCustomerOrder,
} from "./data/orderSubmissionService";
import homeHeroImage from "./assets/home-heroimg.png";
import { ImageWithSkeleton } from "./components/common/Skeleton";
import Reveal from "./components/common/Reveal";
import {
  showClosedStore,
  showConfirm,
  showError,
  showInfo,
  showSuccess,
} from "./utils/swal";

const money = formatMoney;
const FAVORITE_ORDERS_KEY = "motopots-favorite-orders";

const readFavoriteOrders = () => {
  try {
    const stored = JSON.parse(
      localStorage.getItem(FAVORITE_ORDERS_KEY) || "[]",
    );
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
};

const savedOrderSignature = (order) =>
  JSON.stringify({
    orderType: order.orderType,
    items: (order.items || []).map((item) => ({
      productId: item.productId,
      variant: item.variant,
      flavor: item.flavor,
      addOns: item.addOns || [],
      notes: item.notes || "",
      quantity: item.quantity,
    })),
  });

function mergeCustomerOrderSources(serverOrders, localOrders) {
  const localByServerId = new Map(
    localOrders.filter((order) => order.orderId).map((order) => [String(order.orderId), order]),
  );
  const serverIds = new Set(serverOrders.map((order) => String(order.orderId)));
  return [
    ...serverOrders.map((order) => {
      const local = localByServerId.get(String(order.orderId));
      return {
        ...local,
        ...order,
        items: order.items?.length ? order.items : local?.items || [],
        deliveryAddress: local?.deliveryAddress || order.deliveryAddress,
        source: "supabase",
      };
    }),
    ...localOrders.filter((order) => !order.orderId || !serverIds.has(String(order.orderId))),
  ];
}

const toMinutes = (time) => {
  const [hours, minutes] = String(time || "")
    .split(":")
    .map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes)
    ? hours * 60 + minutes
    : null;
};

const formatTime = (time) => {
  const minutes = toMinutes(time);
  if (minutes === null) return "";
  const hours = Math.floor(minutes / 60) % 24;
  const mins = minutes % 60;
  return `${hours % 12 || 12}:${String(mins).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}`;
};

const getNextOpening = (schedule) => {
  if (!schedule) return null;
  const now = new Date();
  const dateParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const getPart = (type) => dateParts.find((part) => part.type === type)?.value;
  const currentMinutes =
    Number(getPart("hour")) * 60 + Number(getPart("minute"));
  const todayDate = new Date(
    `${getPart("year")}-${getPart("month")}-${getPart("day")}T12:00:00Z`,
  );

  for (let offset = 0; offset < 14; offset += 1) {
    const candidate = new Date(todayDate);
    candidate.setUTCDate(todayDate.getUTCDate() + offset);
    const dayName = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      weekday: "long",
    }).format(candidate);
    const entry = schedule[dayName];
    if (!entry?.enabled || !entry.opening) continue;

    const openingMinutes = toMinutes(entry.opening);
    const closingMinutes = toMinutes(entry.closing);
    if (
      offset === 0 &&
      candidate.toISOString().slice(0, 10) ===
        todayDate.toISOString().slice(0, 10)
    ) {
      if (openingMinutes !== null && currentMinutes < openingMinutes) {
        return { dayName, date: candidate, opening: entry.opening, offset: 0 };
      }
      if (closingMinutes !== null) {
        if (
          closingMinutes > openingMinutes &&
          currentMinutes < closingMinutes
        ) {
          continue;
        }
        if (
          closingMinutes < openingMinutes &&
          currentMinutes < closingMinutes
        ) {
          continue;
        }
      }
      continue;
    }

    if (offset > 0)
      return { dayName, date: candidate, opening: entry.opening, offset };
  }
  return null;
};

function FavoriteHeart({ filled = false }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5">
      <path
        d="M20.8 8.6c0 5.5-8.8 10.2-8.8 10.2S3.2 14.1 3.2 8.6A4.6 4.6 0 0112 6.3a4.6 4.6 0 018.8 2.3z"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function CustomerDashboard() {
  const location = useLocation();
  const navigate = useNavigate();
  const isMenuPage = location.pathname === "/customer/menu";
  const isCartPage = location.pathname === "/customer/cart";
  const isFavoritesPage = location.pathname === "/customer/favorites";
  const isCheckoutPage = location.pathname === "/customer/checkout";
  const isDedicatedPage = isCartPage || isFavoritesPage;
  const [activeSection, setActiveSection] = useState("menu");
  const [showOrders, setShowOrders] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [confirmationOrder, setConfirmationOrder] = useState(null);
  const orderSubmissionRef = useRef({ key: null, proof: null, proofPath: null });
  const [favoriteOrders, setFavoriteOrders] = useState(readFavoriteOrders);
  const [favoriteName, setFavoriteName] = useState("");
  const [favoriteNotice, setFavoriteNotice] = useState("");
  const [favoriteToEdit, setFavoriteToEdit] = useState(null);
  const [checkoutOrderType, setCheckoutOrderType] = useState("Pickup");
  const checkoutOpen = activeSection === "checkout" || isCheckoutPage;
  const confirmationOpen = activeSection === "confirmation" && Boolean(confirmationOrder);
  const [storeStatus, setStoreStatus] = useState("closed");
  const closedPopupShownRef = useRef(false);
  const [catalogItems, setCatalogItems] = useState([]);
  const [catalogCategories, setCatalogCategories] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const catalogRequestRef = useRef(0);
  const [cart, setCart] = useState(() =>
    JSON.parse(localStorage.getItem("motopots-cart") || "{}"),
  );
  const [localOrders, setLocalOrders] = useState(readOrders);
  const [serverOrders, setServerOrders] = useState([]);
  const customerOrderRequestRef = useRef(0);
  const orders = useMemo(
    () => mergeCustomerOrderSources(serverOrders, localOrders),
    [localOrders, serverOrders],
  );

  useEffect(() => {
    if (!checkoutOpen && !confirmationOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [checkoutOpen, confirmationOpen]);
  const loadCustomerOrderHistory = useCallback(async () => {
    const requestId = ++customerOrderRequestRef.current;
    try {
      const loadedOrders = await loadCustomerOrders();
      if (requestId === customerOrderRequestRef.current) setServerOrders(loadedOrders);
    } catch (error) {
      if (requestId === customerOrderRequestRef.current) {
        console.error("Unable to load customer orders.", error);
      }
    }
  }, []);
  const loadCustomerCatalog = useCallback(async () => {
    const requestId = ++catalogRequestRef.current;
    setCatalogLoading(true);
    setCatalogError("");
    try {
      const catalog = await loadPublicCatalog();
      if (requestId !== catalogRequestRef.current) return;
      setCatalogItems(catalog.items);
      setCatalogCategories(catalog.categories);
    } catch (error) {
      if (requestId !== catalogRequestRef.current) return;
      setCatalogItems([]);
      setCatalogCategories([]);
      setCatalogError(error.message || "Unable to load the menu.");
    } finally {
      if (requestId === catalogRequestRef.current) setCatalogLoading(false);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadCustomerOrderHistory();
    return () => {
      customerOrderRequestRef.current += 1;
    };
  }, [loadCustomerOrderHistory, showOrders]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadCustomerCatalog();
    return () => {
      catalogRequestRef.current += 1;
    };
  }, [loadCustomerCatalog]);
  useEffect(() => {
    const interval = window.setInterval(loadCustomerCatalog, 5000);
    return () => window.clearInterval(interval);
  }, [loadCustomerCatalog]);
  useEffect(() => {
    if (location.pathname !== "/customer/order" && !isMenuPage)
      return undefined;
    const frame = window.requestAnimationFrame(() => {
      document
        .getElementById("customer-menu")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isMenuPage, location.pathname]);
  useEffect(
    () => localStorage.setItem("motopots-cart", JSON.stringify(cart)),
    [cart],
  );
  useEffect(
    () =>
      localStorage.setItem(FAVORITE_ORDERS_KEY, JSON.stringify(favoriteOrders)),
    [favoriteOrders],
  );
  useEffect(() => {
    const syncStoreStatus = async () => {
      const status = await readStoreStatus();
      setStoreStatus(status);
      if (status === "closed") {
        let schedule = null;
        try {
          schedule = await readSchedule();
        } catch (error) {
          console.error("Unable to read the store operating schedule.", error);
        }
        const nextOpeningInfo = getNextOpening(schedule);
        let openingLabel = "";
        if (nextOpeningInfo) {
          const dateLabel =
            nextOpeningInfo.offset === 0
              ? "today"
              : nextOpeningInfo.offset === 1
                ? "tomorrow"
                : new Intl.DateTimeFormat("en-US", {
                    timeZone: "Asia/Manila",
                    weekday: "long",
                    month: "short",
                    day: "numeric",
                  }).format(nextOpeningInfo.date);
          openingLabel = `${dateLabel} (${nextOpeningInfo.dayName}) at ${formatTime(nextOpeningInfo.opening)}`;
        }

        if (!closedPopupShownRef.current) {
          closedPopupShownRef.current = true;
          showClosedStore(
            "Store Currently Closed",
            openingLabel
              ? `We're currently closed. We'll be open ${openingLabel}.`
              : "We're currently closed. Please check back for our next operating schedule.",
          );
        }
      }
    };
    syncStoreStatus();
    const interval = window.setInterval(syncStoreStatus, 5000);
    const handleStorage = (event) => {
      if (event.key === "motopots-store-status") syncStoreStatus();
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);
  useEffect(() => {
    const syncOrders = (event) => {
      if (!event.key || event.key === ORDERS_STORAGE_KEY)
        setLocalOrders(readOrders());
    };
    window.addEventListener("storage", syncOrders);
    window.addEventListener(ORDERS_UPDATED_EVENT, syncOrders);
    return () => {
      window.removeEventListener("storage", syncOrders);
      window.removeEventListener(ORDERS_UPDATED_EVENT, syncOrders);
    };
  }, []);
  const cartItems = useMemo(() => Object.values(cart).map((item) => {
    const product = catalogItems.find((candidate) => candidate.itemId === item.menuItemId);
    return {
      ...item,
      inventoryAvailable: product
        ? isCatalogItemAvailableForQuantity(product, item.quantity)
        : false,
    };
  }), [cart, catalogItems]);
  const subtotal = cartItems.reduce(
    (sum, item) =>
      sum + (item.finalUnitPrice ?? item.price ?? 0) * item.quantity,
    0,
  );
  const addToCart = (item) => {
    if (storeStatus === "closed") {
      showError(
        "Store is closed",
        "Sorry, we're currently closed and not accepting orders.",
      );
      return;
    }
    const product = catalogItems.find((candidate) => candidate.itemId === item.menuItemId);
    const nextQuantity = (cart[item.id]?.quantity || 0) + 1;
    if (!product || !isCatalogItemAvailableForQuantity(product, nextQuantity)) {
      showError("Out of Stock", getCatalogInventoryAvailabilityError(product, nextQuantity) || "There is not enough ingredient stock for that quantity.");
      return;
    }
    setCart((current) => ({
      ...current,
      [item.id]: {
        ...item,
        quantity: nextQuantity,
        subtotal: item.finalUnitPrice * nextQuantity,
      },
    }));
    showSuccess("Added to cart successfully", item.name);
  };
  const editCartItem = (savedItem) => {
    const resolved = resolveFavoriteItem(savedItem);
    if (resolved.error) {
      showError("Unable to edit item", resolved.error);
      return;
    }
    setFavoriteToEdit(savedItem);
    setActiveSection("menu");
    navigate("/customer/menu");
  };
  const resolveFavoriteItem = (savedItem) => {
    const product = catalogItems.find(
      (item) =>
        item.itemId === savedItem.menuItemId ||
        item.legacyId === savedItem.productId ||
        item.id === savedItem.productId,
    );
    if (!product)
      return {
        error: `${savedItem.name || "An item"} is no longer available.`,
      };
    const variant =
      product.variants.find((item) => item.id === savedItem.variantId) ||
      product.variants.find((item) => item.label === savedItem.variant);
    if (!variant)
      return {
        error: `${product.name} no longer has the saved size or flavor.`,
      };
    const savedOptionIds = savedItem.optionIds || [];
    const savedAddOns = savedItem.addOns || [];
    const optionIds = savedOptionIds.length
      ? savedOptionIds
      : (product.options || [])
          .filter((option) => savedAddOns.includes(option.label))
          .map((option) => option.id);
    if (optionIds.length !== (savedOptionIds.length || savedAddOns.length))
      return {
        error: `One or more add-ons for ${product.name} are no longer available.`,
      };
    return {
      product,
      selection: {
        variantId: variant.id,
        flavor: savedItem.flavor || variant.flavor,
        optionIds,
        notes: savedItem.notes || "",
      },
    };
  };
  const reorderFavorite = (savedOrder) => {
    if (storeStatus === "closed") {
      showError(
        "Store is closed",
        "Sorry, we're currently closed and not accepting orders.",
      );
      return;
    }
    const resolved = savedOrder.items.map(resolveFavoriteItem);
    const error = resolved.find((item) => item.error);
    if (error) {
      showError("Unable to reorder", error.error);
      return;
    }
    const unavailable = resolved.find(
      (item, index) => !isCatalogItemAvailableForQuantity(
        item.product,
        (savedOrder.items[index]?.quantity || 1),
      ),
    );
    if (unavailable) {
      showError("Out of Stock", `${unavailable.product.name} no longer has enough ingredient stock.`);
      return;
    }
    setCart((current) =>
      resolved.reduce(
        (next, item, index) => {
          const cartItem = makeCatalogCartItem(item.product, item.selection);
          const savedItem = savedOrder.items[index];
          cartItem.quantity = savedItem.quantity || 1;
          cartItem.subtotal = cartItem.finalUnitPrice * cartItem.quantity;
          return {
            ...next,
            [cartItem.id]: {
              ...cartItem,
              quantity: (next[cartItem.id]?.quantity || 0) + cartItem.quantity,
              subtotal:
                cartItem.finalUnitPrice *
                ((next[cartItem.id]?.quantity || 0) + cartItem.quantity),
            },
          };
        },
        { ...current },
      ),
    );
    setCheckoutOrderType(savedOrder.orderType || "Pickup");
    setActiveSection("menu");
    if (isFavoritesPage) navigate("/customer/cart");
    setFavoriteNotice("Saved order added to your cart.");
    showSuccess("Added to cart successfully");
  };
  const editFavorite = (savedOrder) => {
    const firstItem = savedOrder.items?.[0];
    const resolved = firstItem && resolveFavoriteItem(firstItem);
    if (!resolved || resolved.error) {
      showError(
        "Saved order unavailable",
        resolved?.error || "This saved order is unavailable.",
      );
      return;
    }
    setCheckoutOrderType(savedOrder.orderType || "Pickup");
    setFavoriteToEdit({
      ...firstItem,
      favoriteId: savedOrder.id,
      itemIndex: 0,
    });
    setActiveSection("menu");
    navigate("/customer/menu");
  };
  const removeFavorite = (favoriteId) =>
    setFavoriteOrders((current) =>
      current.filter((order) => order.id !== favoriteId),
    );
  const addFavoriteItemToCart = (savedItem) => {
    if (storeStatus === "closed") {
      showError(
        "Store is closed",
        "Sorry, we're currently closed and not accepting orders.",
      );
      return;
    }
    const resolved = resolveFavoriteItem(savedItem);
    if (resolved.error) {
      showError("Unable to add favorite", resolved.error);
      return;
    }
    const cartItem = makeCatalogCartItem(resolved.product, resolved.selection);
    const quantity = savedItem.quantity || 1;
    const existingQuantity = cart[cartItem.id]?.quantity || 0;
    if (!isCatalogItemAvailableForQuantity(resolved.product, existingQuantity + quantity)) {
      showError("Out of Stock", `${resolved.product.name} does not have enough ingredient stock for that quantity.`);
      return;
    }
    setCart((current) => {
      const nextQuantity = (current[cartItem.id]?.quantity || 0) + quantity;
      return {
        ...current,
        [cartItem.id]: {
          ...cartItem,
          quantity: nextQuantity,
          subtotal: cartItem.finalUnitPrice * nextQuantity,
        },
      };
    });
    showSuccess("Added to cart successfully", cartItem.name);
  };
  const customizeFavoriteItem = (favoriteId, itemIndex) => {
    if (storeStatus === "closed") {
      showError(
        "Store is closed",
        "Sorry, we're currently closed and not accepting orders.",
      );
      return;
    }
    const favorite = favoriteOrders.find((order) => order.id === favoriteId);
    const savedItem = favorite?.items?.[itemIndex];
    if (!savedItem) {
      showError(
        "Favorite item unavailable",
        "This saved item could not be found.",
      );
      return;
    }
    const resolved = resolveFavoriteItem(savedItem);
    if (resolved.error) {
      showError("Favorite item unavailable", resolved.error);
      return;
    }
    setFavoriteToEdit({ ...savedItem, favoriteId, itemIndex });
    setActiveSection("menu");
    navigate("/customer/menu");
  };
  const confirmationFavorite =
    confirmationOrder &&
    favoriteOrders.find(
      (order) =>
        savedOrderSignature(order) === savedOrderSignature(confirmationOrder),
    );
  const saveConfirmationAsFavorite = () => {
    if (!confirmationOrder) return;
    const snapshot = {
      ...confirmationOrder,
      id: `favorite-${Date.now()}`,
      name: favoriteName.trim(),
      savedAt: new Date().toISOString(),
      items: confirmationOrder.items.map((item) => ({
        ...item,
        savedPrice: item.finalUnitPrice ?? item.price,
      })),
    };
    if (
      favoriteOrders.some(
        (order) => savedOrderSignature(order) === savedOrderSignature(snapshot),
      )
    ) {
      setFavoriteNotice("This order is already in your favorites.");
      showInfo("Already saved", "This order is already in your favorites.");
      return;
    }
    setFavoriteOrders((current) => [snapshot, ...current]);
    setFavoriteNotice("Order added to your favorites!");
    showSuccess("Added to favorites successfully");
    setFavoriteName("");
  };
  const removeConfirmationFavorite = () => {
    if (!confirmationFavorite) return;
    removeFavorite(confirmationFavorite.id);
    setFavoriteNotice("Order removed from your favorites.");
    showSuccess("Removed from favorites successfully");
  };
  const changeQuantity = (id, amount) =>
    setCart((current) => {
      const nextQuantity = (current[id]?.quantity || 0) + amount;
      if (nextQuantity <= 0) {
        const next = { ...current };
        delete next[id];
        return next;
      }
      if (amount > 0) {
        const product = catalogItems.find((candidate) => candidate.itemId === current[id]?.menuItemId);
        if (!product || !isCatalogItemAvailableForQuantity(product, nextQuantity)) return current;
      }
      return {
        ...current,
        [id]: {
          ...current[id],
          quantity: nextQuantity,
          subtotal:
            (current[id].finalUnitPrice ?? current[id].price) * nextQuantity,
        },
      };
    });
  const removeFromCart = async (id) => {
    const result = await showConfirm({
      title: "Remove this item?",
      text: "Are you sure you want to remove this item from your cart?",
      confirmText: "Yes, remove",
      cancelText: "Keep item",
    });
    if (!result.isConfirmed) return;
    setCart((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    showSuccess("Item removed from cart");
  };
  const beginCheckout = () => {
    if (storeStatus === "closed") {
      showError(
        "Store is closed",
        "Sorry, we're currently closed and not accepting orders.",
      );
      return;
    }
    if (cartItems.length) setActiveSection("checkout");
  };
  const updateCartNotes = (id, notes) =>
    setCart((current) => ({ ...current, [id]: { ...current[id], notes } }));
  const placeOrder = async (paymentData) => {
    const latestStatus = await readStoreStatus();
    if (latestStatus === "closed") {
      setStoreStatus("closed");
      showError(
        "Store is closed",
        "Sorry, we're currently closed and not accepting orders.",
      );
      setSubmittingOrder(false);
      return;
    }
    if (!cartItems.length || submittingOrder) return;
    const unavailableItem = cartItems.find((item) => item.inventoryAvailable === false);
    if (unavailableItem) {
      showError("Out of Stock", `${unavailableItem.name} no longer has enough ingredient stock.`);
      return;
    }
    setSubmittingOrder(true);
    try {
      const submissionAttempt = getOrCreateOrderSubmissionAttempt(cartItems);
      const previousAttempt = orderSubmissionRef.current;
      const replacingProof = Boolean(
        paymentData.proof &&
        submissionAttempt.proofPath &&
        previousAttempt.proof !== paymentData.proof,
      );
      if (replacingProof) {
        clearOrderSubmissionProofPath(submissionAttempt);
        submissionAttempt.proofPath = null;
      }
      orderSubmissionRef.current = {
        ...submissionAttempt,
        proofPath: replacingProof
          ? null
          : previousAttempt.key === submissionAttempt.key
            ? previousAttempt.proofPath || submissionAttempt.proofPath
            : submissionAttempt.proofPath,
      };
      let proofPath = orderSubmissionRef.current.proofPath;
      if (paymentData.orderType !== "Delivery" && paymentData.proof && !proofPath) {
        proofPath = await uploadPaymentProof(paymentData.proof);
        orderSubmissionRef.current.proof = paymentData.proof;
        orderSubmissionRef.current.proofPath = proofPath;
        setOrderSubmissionProofPath(submissionAttempt, proofPath);
      }
      const serverOrder = await submitCustomerOrder({
        idempotencyKey: submissionAttempt.key,
        orderType: paymentData.orderType,
        orderSource: "Customer",
        paymentMethod: paymentData.paymentMethod,
        referenceNumber: paymentData.referenceNumber || "",
        paymentProofPath: paymentData.orderType === "Delivery" ? null : proofPath || null,
        items: cartItems.map((item) => ({
          menuItemId: item.menuItemId,
          variantId: item.variantId,
          optionIds: item.optionIds || [],
          quantity: item.quantity,
          notes: item.notes || "",
        })),
        deliveryAddress: paymentData.deliveryAddress
          ? {
              ...paymentData.deliveryAddress,
              city: String(paymentData.deliveryAddress.city || "").toLowerCase(),
              recipientName: paymentData.customer?.name || "",
              recipientContact: paymentData.customer?.phone || "",
            }
          : null,
      });
      const createdAt = new Date().toISOString();
      const currentOrders = readOrders();
      const order = recordOrderStatus(
        {
          source: "supabase-local",
          id: serverOrder.orderNo,
          orderId: serverOrder.orderId,
          createdAt,
          customer: paymentData.customer,
          orderType: paymentData.orderType,
          items: cartItems.map((item) => ({
            ...item,
            subtotal: (item.finalUnitPrice ?? item.price) * item.quantity,
          })),
          total: Number(serverOrder.total),
          deliveryFee: Number(serverOrder.deliveryFee || 0),
          deliveryFeeConfirmed: serverOrder.deliveryFeeConfirmed === true,
          paymentMethod: paymentData.paymentMethod,
          paymentStatus: serverOrder.paymentStatus,
          paymentReference: paymentData.referenceNumber || "",
          paymentProofPath: paymentData.orderType === "Delivery" ? null : proofPath || null,
          deliveryAddressId: paymentData.deliveryAddressId || null,
          deliveryAddress: paymentData.deliveryAddress ? { ...paymentData.deliveryAddress } : null,
          orderStatus: serverOrder.orderStatus,
          status: serverOrder.orderStatus,
        },
        serverOrder.orderStatus,
        { timestamp: createdAt, changedBy: "", remarks: "Order placed" },
      );
      const updatedOrders = [order, ...currentOrders];
      saveOrders(updatedOrders);
      setLocalOrders(updatedOrders);
      setCart({});
      setConfirmationOrder(order);
      setActiveSection("confirmation");
      clearOrderSubmissionAttempt(submissionAttempt);
      orderSubmissionRef.current = { key: null, proof: null, proofPath: null };
    } catch (error) {
      if (error.proofCleanedUp) {
        clearOrderSubmissionProofPath(orderSubmissionRef.current);
        orderSubmissionRef.current.proofPath = null;
      }
      showError("Order submission failed", error.message || "Please try again.");
      throw error;
    } finally {
      setSubmittingOrder(false);
    }
  };
  return (
    <div className="min-h-screen text-[#F5F5F5]">
      <CustomerNavbar
        onOrdersClick={() => setShowOrders(true)}
        onProfileClick={() => setShowProfile(true)}
        cartItems={cartItems}
        subtotal={subtotal}
        onQuantityChange={changeQuantity}
        onRemove={removeFromCart}
        onNotesChange={updateCartNotes}
        onCheckout={beginCheckout}
        favoriteOrders={favoriteOrders}
        favoriteCount={favoriteOrders.length}
        onReorderFavorite={reorderFavorite}
        onEditFavorite={editFavorite}
        onRemoveFavorite={removeFavorite}
      />
      <main className="customer-dashboard w-full py-0">
        <div className="w-full">
          {isCartPage && (
            <CustomerCartPage
              cartItems={cartItems}
              subtotal={subtotal}
              storeOpen={storeStatus === "open"}
              onQuantityChange={changeQuantity}
              onRemove={removeFromCart}
              onEdit={editCartItem}
              onCheckout={beginCheckout}
            />
          )}
          {isFavoritesPage && (
            <CustomerFavoritesPage
              favoriteOrders={favoriteOrders}
              catalogItems={catalogItems}
              storeOpen={storeStatus === "open"}
              onAddToCart={addFavoriteItemToCart}
              onReorder={reorderFavorite}
              onCustomize={customizeFavoriteItem}
              onRemove={removeFavorite}
            />
          )}
          {!isDedicatedPage && activeSection === "menu" && (
            <>
              <section
                id="home"
                className="customer-hero mp-hero relative isolate flex min-h-[calc(100svh-76px)] items-center overflow-hidden py-8 sm:py-5"
              >
                <div className="mx-auto w-full pl-4 pr-4 sm:pl-6 sm:pr-6 lg:pl-8 lg:pr-0">
                  <div className="grid grid-cols-1 items-center gap-10 sm:gap-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-6">
                    <Reveal className="order-2 min-w-0 max-w-4xl lg:order-1 lg:-translate-y-3" delay={80}>
                      <div
                        className={`store-status-badge mb-5 flex w-fit max-w-full items-start gap-2.5 rounded-full border px-3.5 py-2 text-xs font-extrabold tracking-[0.08em] sm:text-sm ${storeStatus === "open" ? "store-status-open" : "store-status-closed"}`}
                      >
                        <span
                          className={`mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full ${storeStatus === "open" ? "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]" : "bg-[#E63946] shadow-[0_0_10px_rgba(230,57,70,0.8)]"}`}
                        />
                        <span>{storeStatus === "open" ? "OPEN NOW" : "CLOSED"}</span>
                        {storeStatus === "closed" && (
                          <span className="font-medium tracking-normal text-[#D1D1D6]">
                            — Sorry, we're currently closed and not accepting
                            orders.
                          </span>
                        )}
                      </div>
                      <p className="mb-2 font-sans text-sm font-extrabold uppercase tracking-[3px] text-[#E63946]">
                        Welcome to
                      </p>

                      <h1 className="hero-heading mb-1 italic">
                        <span className="hero-brand block text-[clamp(42px,10vw,80px)] text-[#F5F5F5] ">
                          Motopot's
                        </span>

                        <span className="mt-0 block text-[clamp(24px,4.5vw,28px)] text-[#F5F5F5]">
                          <span className="hero-accent">Food House</span>
                        </span>
                      </h1>
                      <p className="mb-3 mt-3 max-w-[780px] text-lg leading-[1.55] text-[#A1A1AA] sm:text-xl">
                        Grilled, sizzling and sweet, all in one place. Order
                        your favorites online and we&apos;ll get them ready for
                        you.
                      </p>
                      <ul className="mb-0 flex list-none flex-wrap gap-2 p-0">
                        {[
                          "Bacolod Chicken Inasal",
                          "Takoyaki",
                          "Halo-Halo",
                        ].map((item) => (
                          <li
                            key={item}
                            className="rounded-full border border-white/10 bg-[#22222B] px-3 py-1 text-sm font-extrabold text-[#F5F5F5] transition-all duration-300 hover:-translate-y-0.5 hover:border-[#E63946]/40 hover:bg-[#2b2025]"
                          >
                            {item}
                          </li>
                        ))}
                      </ul>
                      <div className="mt-4">
                        <Link
                          to="/customer/order"
                          className="inline-flex min-h-12 items-center justify-center rounded-full border border-[#E63946] bg-[#E63946] px-6 py-3 font-sans font-medium text-white shadow-lg shadow-[#E63946]/20 transition-all duration-200 hover:bg-[#C92D3A] active:scale-[0.99] focus:outline-none focus:ring-4 focus:ring-[#E63946]/25"
                        >
                          Order Now
                        </Link>
                      </div>
                    </Reveal>
                    <Reveal className="order-1 hidden min-w-0 items-center justify-end sm:flex lg:order-2" delay={180} scale>
                      <div className="w-full max-w-[1000px] transition-transform duration-700 ease-out hover:scale-[1.02] lg:w-[90%] lg:max-w-none lg:-translate-y-1">
                        <ImageWithSkeleton
                          src={homeHeroImage}
                          alt="Bacolod chicken inasal served with rice"
                          className="block h-auto w-full object-contain drop-shadow-[0_1.5rem_1.75rem_rgba(0,0,0,0.42)] [mask-image:linear-gradient(to_bottom,black_82%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_bottom,black_82%,transparent_100%)]"
                        />
                      </div>
                    </Reveal>
                  </div>
                </div>
              </section>

              <section
                id="customer-menu"
                className="relative z-10 min-h-screen w-full py-3"
              >
                <div className="mx-auto w-full max-w-8xl px-4 text-center sm:px-6 lg:px-4">
                  <h2 className="display-heading mb-1 text-3xl text-[#F5F5F5] sm:text-4xl">
                    Our Menu
                  </h2>
                  <p className="mb-3 text-base leading-[1.55] text-[#A1A1AA]">
                    {isMenuPage
                      ? "Browse products by category and compare descriptions and prices."
                      : "Choose your favorites, customize your order, and add them to your cart."}
                  </p>
                  <Menu
                    onAddToCart={addToCart}
                    cart={cart}
                    catalogItems={catalogItems}
                    catalogCategories={catalogCategories}
                    catalogLoading={catalogLoading}
                    catalogError={catalogError}
                    onRetryCatalog={loadCustomerCatalog}
                    showAddToCart={!isMenuPage && storeStatus === "open"}
                    browseMode={isMenuPage}
                    favoriteToEdit={favoriteToEdit}
                    onFavoriteEditHandled={() => setFavoriteToEdit(null)}
                  />
                </div>
              </section>
            </>
          )}
        </div>
        {!isDedicatedPage && activeSection === "menu" && (
          <>
            <section
              id="customer-about"
              className="mb-10 bg-[#15151C]/60 px-4 py-10 sm:px-6 lg:px-4"
            >
              <h2 className="display-heading mb-8 text-center text-3xl text-[#F5F5F5] sm:mb-12 sm:text-4xl">
                About Us
              </h2>
              <div className="mx-auto w-full max-w-6xl">
                <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
                  <div className="min-w-0 lg:col-span-7">
                    <h1 className="hero-heading mb-1 italic">
                      <span className="hero-brand block text-[clamp(42px,10vw,80px)] text-[#F5F5F5]">
                        Motopot&apos;s
                      </span>
                      <span className="mt-0 block text-[clamp(24px,4.5vw,28px)] text-[#F5F5F5]">
                        <span className="hero-accent">Food House</span>
                      </span>
                    </h1>
                    <p className="mb-3 mt-3 max-w-[780px] text-lg leading-[1.55] text-[#A1A1AA]">
                      Enjoy Bacolod Chicken Inasal, freshly made Takoyaki, and
                      sweet Halo-Halo. Browse our menu and place your order
                      online for pickup.
                    </p>
                  </div>
                  <div className="min-w-0 lg:col-span-5">
                    <FAQ />
                  </div>
                </div>
              </div>
            </section>
            <Footer />
          </>
        )}
        <div className="mx-auto max-w-7xl px-5">
          {checkoutOpen && (
            <div className="mobile-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4" role="presentation">
              <section
                role="dialog"
                aria-modal="true"
                aria-labelledby="checkout-modal-title"
                className="relative max-h-[calc(100dvh-1.5rem)] w-full max-w-6xl overflow-y-auto rounded-2xl border border-white/10 bg-[#22222B] p-4 shadow-xl shadow-black/30 sm:max-h-[calc(100dvh-2rem)] sm:p-6"
              >
                <span id="checkout-modal-title" className="sr-only">Checkout</span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveSection("menu");
                    if (isCheckoutPage) navigate("/customer");
                  }}
                  aria-label="Close checkout"
                  className="absolute right-5 top-4 z-10 rounded-lg px-2 text-2xl leading-none text-[#A1A1AA] hover:text-[#E63946]"
                >
                  &times;
                </button>
                <Checkout
                  cartItems={cartItems}
                  subtotal={subtotal}
                  initialOrderType={checkoutOrderType}
                  onSubmit={placeOrder}
                  submitting={submittingOrder || storeStatus === "closed"}
                  storeOpen={storeStatus === "open"}
                />
              </section>
            </div>
          )}
          {confirmationOpen && (
            <div className="mobile-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4" role="presentation">
              <section
                role="dialog"
                aria-modal="true"
                aria-labelledby="order-submitted-title"
                className="relative max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/10 bg-[#22222B] p-6 shadow-xl shadow-black/30 sm:max-h-[calc(100dvh-2rem)] sm:p-10"
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveSection("menu");
                    if (isCheckoutPage) navigate("/customer");
                  }}
                  aria-label="Close order submitted dialog"
                  className="absolute right-5 top-4 z-10 rounded-lg px-2 text-2xl leading-none text-[#A1A1AA] hover:text-[#E63946]"
                >
                  &times;
                </button>
              <div className="text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-green-500/15 text-3xl text-green-300">
                  ✓
                </div>
                <h1 className="mt-4 text-3xl font-extrabold text-[#F5F5F5]">
                  <span id="order-submitted-title">Order Submitted</span>
                </h1>
                <p className="mt-2 text-[#A1A1AA]">
                  Order #{formatOrderId(confirmationOrder.id)} was received.
                </p>
              </div>
              <div className="mt-8 grid gap-4 rounded-xl bg-[#22222B]/60 p-4 text-sm sm:grid-cols-2">
                <p>
                  <span className="text-[#A1A1AA]">Customer</span>
                  <br />
                  <strong>{confirmationOrder.customer.name}</strong>
                </p>
                <p>
                  <span className="text-[#A1A1AA]">Order date</span>
                  <br />
                  <strong>
                    {new Date(confirmationOrder.createdAt).toLocaleString()}
                  </strong>
                </p>
                <p>
                  <span className="text-[#A1A1AA]">Payment</span>
                  <br />
                  <strong>{confirmationOrder.paymentMethod}</strong>
                </p>
                <p>
                  <span className="text-[#A1A1AA]">Payment status</span>
                  <br />
                  <strong className="text-[#E63946]">
                    {confirmationOrder.paymentStatus}
                  </strong>
                </p>
                <p>
                  <span className="text-[#A1A1AA]">Order status</span>
                  <br />
                  <strong>{confirmationOrder.orderStatus}</strong>
                </p>
                <p>
                  <span className="text-[#A1A1AA]">Total</span>
                  <br />
                    <strong className="text-[#E63946]">
                      {money(confirmationOrder.total)}
                  </strong>
                    {confirmationOrder.orderType === "Delivery" && confirmationOrder.deliveryFeeConfirmed !== true && <small className="mt-1 block text-xs font-normal text-yellow-200">Subtotal shown. Delivery fee and final total are pending staff confirmation.</small>}
                </p>
              </div>
              {confirmationOrder.orderType === "Delivery" &&
                confirmationOrder.deliveryAddress && (
                  <div className="mt-4 rounded-xl border border-[#E63946]/25 bg-[#E63946]/5 p-4 text-sm">
                    <p className="font-extrabold text-[#F5F5F5]">
                      Delivery address ·{" "}
                      {confirmationOrder.deliveryAddress.label}
                    </p>
                    <p className="mt-1 text-[#A1A1AA]">
                      {[
                        confirmationOrder.deliveryAddress.houseNumber,
                        confirmationOrder.deliveryAddress.street,
                        confirmationOrder.deliveryAddress.subdivision,
                        confirmationOrder.deliveryAddress.barangay,
                        confirmationOrder.deliveryAddress.city,
                        confirmationOrder.deliveryAddress.province,
                        confirmationOrder.deliveryAddress.region,
                        confirmationOrder.deliveryAddress.postalCode,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </p>
                    {confirmationOrder.deliveryAddress.landmark && (
                      <p className="mt-1 text-[#A1A1AA]">
                        Landmark: {confirmationOrder.deliveryAddress.landmark}
                      </p>
                    )}
                    {confirmationOrder.deliveryFeeConfirmed === true ? (
                      <p className="mt-2 font-bold text-emerald-300">Delivery fee confirmed: {money(confirmationOrder.deliveryFee || 0)}</p>
                    ) : (
                      <p className="mt-2 font-bold text-yellow-200">Delivery fee pending staff confirmation.</p>
                    )}
                  </div>
                )}
              {confirmationOrder.paymentMethod === "GCash" && confirmationOrder.paymentStatus === "Pending Verification" && (
                <p className="mt-5 rounded-xl border border-yellow-400/30 bg-yellow-500/10 px-4 py-3 text-sm text-yellow-200">
                  Your GCash payment is pending verification. It will not be
                  marked as paid until authorized staff confirms it.
                </p>
              )}
              {confirmationOrder.orderType === "Delivery" && confirmationOrder.deliveryFeeConfirmed === true && confirmationOrder.paymentStatus === "Unpaid" && (
                <p className="mt-5 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
                  Your delivery fee is confirmed. Submit GCash reference details and payment proof from My Orders if you want to pay by GCash.
                </p>
              )}
              <div className="mt-6 space-y-3">
                {confirmationOrder.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex justify-between gap-4 border-b border-white/10 pb-3 text-sm"
                  >
                    <div>
                      <p className="font-bold text-[#F5F5F5]">
                        {item.name} × {item.quantity}
                      </p>
                      <p className="text-[#A1A1AA]">
                        {item.details?.join(" · ")}
                      </p>
                      {item.notes && (
                        <p className="mt-1 italic text-[#D8A6AA]">
                          Note: {item.notes}
                        </p>
                      )}
                    </div>
                    <span className="font-bold text-[#E63946]">
                      {money(item.subtotal)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:justify-center">
                <button
                  type="button"
                  onClick={() => setShowOrders(true)}
                  className="rounded-xl bg-[#E63946] px-5 py-3 font-bold text-white hover:bg-[#C92D3A]"
                >
                  View My Orders
                </button>
                <button
                  type="button"
                  onClick={() =>
                    isCheckoutPage
                      ? navigate("/customer/menu")
                      : setActiveSection("menu")
                  }
                  className="rounded-xl border border-white/10 px-5 py-3 font-bold text-[#F5F5F5] hover:bg-[#22222B]"
                >
                  Back to Menu
                </button>
                <button
                  type="button"
                  onClick={() =>
                    isCheckoutPage
                      ? navigate("/customer")
                      : setActiveSection("menu")
                  }
                  className="rounded-xl border border-white/10 px-5 py-3 font-bold text-[#F5F5F5] hover:bg-[#22222B]"
                >
                  Back to Home
                </button>
              </div>
            <section className="mx-auto mt-5 max-w-3xl rounded-2xl border border-[#E63946]/25 bg-gradient-to-br from-[#E63946]/10 to-[#22222B]/70 p-5 text-center shadow-lg shadow-black/20">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#E63946]/15 text-[#FF8B93]">
                <svg viewBox="0 0 24 24" aria-hidden="true" className="h-6 w-6">
                  <path
                    d="M20.8 8.6c0 5.5-8.8 10.2-8.8 10.2S3.2 14.1 3.2 8.6A4.6 4.6 0 0112 6.3a4.6 4.6 0 018.8 2.3z"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="1.8"
                  />
                </svg>
              </div>
              <h2 className="mt-3 text-lg font-extrabold text-[#F5F5F5]">
                Enjoy this order? Save it to Favorites!
              </h2>
              <p className="mt-1 text-sm text-[#A1A1AA]">
                Save your customized order and easily order it again next time.
              </p>
              <div className="mx-auto mt-4 flex max-w-md flex-col gap-2 sm:flex-row">
                <input
                  value={favoriteName}
                  onChange={(event) => setFavoriteName(event.target.value)}
                  disabled={Boolean(confirmationFavorite)}
                  placeholder="Name this order (optional)"
                  className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#15151C] px-3 py-2.5 text-sm text-[#F5F5F5] outline-none placeholder:text-[#71717A] focus:border-[#E63946] disabled:cursor-not-allowed disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={
                    confirmationFavorite
                      ? removeConfirmationFavorite
                      : saveConfirmationAsFavorite
                  }
                  aria-pressed={Boolean(confirmationFavorite)}
                  className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-extrabold text-white transition ${confirmationFavorite ? "border border-[#E63946]/40 bg-[#E63946]/15 text-[#FF8B93] hover:bg-[#E63946]/25" : "bg-[#E63946] hover:bg-[#C92D3A]"}`}
                >
                  <FavoriteHeart filled={Boolean(confirmationFavorite)} />
                  {confirmationFavorite
                    ? "Saved to Favorites"
                    : "Add to Favorite Orders"}
                </button>
              </div>
              {favoriteNotice && (
                <p
                  role="status"
                  className="mt-3 text-sm font-bold text-emerald-300"
                >
                  {favoriteNotice}
                </p>
              )}
            </section>
            </section>
            </div>
          )}
          {activeSection === "orders" && (
            <section className="rounded-xl border border-white/10 bg-[#15151C] p-6 shadow-lg shadow-black/20">
              <h3 className="text-xl font-bold text-[#E63946]">My Orders</h3>
              {!orders.length ? (
                <p className="mt-3 text-[#A1A1AA]">You have no orders yet.</p>
              ) : (
                <div className="mt-4 space-y-4">
                  {orders.map((order) => (
                    <article
                      key={order.id}
                      className="rounded-lg border border-white/10 bg-[#22222B]/50 p-4"
                    >
                      <div className="flex flex-wrap justify-between gap-2 font-bold text-[#F5F5F5]">
                        <span>Order #{formatOrderId(order.id)}</span>
                        <span>{order.status}</span>
                      </div>
                      <p className="mt-2 text-[#A1A1AA]">
                        {order.items
                          .map((item) => `${item.name} × ${item.quantity}`)
                          .join(", ")}
                      </p>
                      <p className="mt-2 font-extrabold text-[#E63946]">
                        Total: {money(order.total)}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </main>
      {showOrders && <MyOrder orders={orders} onOrdersChanged={setServerOrders} modal onClose={() => setShowOrders(false)} />}
      {showProfile && (
        <ProfileSettings modal onClose={() => setShowProfile(false)} />
      )}
    </div>
  );
}
export default CustomerDashboard;
