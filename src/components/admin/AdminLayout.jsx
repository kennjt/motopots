import { useEffect, useRef, useState } from "react";
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  ReceiptText,
  Settings,
  ShoppingBag,
  Users,
} from "lucide-react";
import { showSuccess } from "../../utils/swal";
import LogoutConfirmationModal from "../common/LogoutConfirmationModal";
import NotificationCenter from "../common/NotificationCenter";
import { useEmployeeAuth } from "../../auth/employeeAuthContext";
import { readStoreStatus } from "../../data/adminSettingsStorage";

const navigation = [
  {
    label: "Overview",
    path: "/staff",
    icon: LayoutDashboard,
    roles: ["owner", "staff"],
  },
  {
    label: "Orders",
    path: "/staff/orders",
    icon: ShoppingBag,
    roles: ["owner", "staff"],
  },
  {
    label: "Inventory",
    path: "/staff/inventory",
    icon: Package,
    roles: ["owner", "staff"],
  },
  {
    label: "Customer",
    path: "/staff/customers",
    icon: Users,
    roles: ["owner", "staff"],
  },
  {
    label: "Expenses",
    path: "/staff/expenses",
    icon: ReceiptText,
    roles: ["owner"],
  },
  {
    label: "Sales Reports",
    path: "/staff/sales-reports",
    icon: ReceiptText,
    roles: ["owner"],
  },
];

export default function AdminLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [storeStatus, setStoreStatus] = useState(null);
  const logoutButtonRef = useRef(null);
  const { role, signOut } = useEmployeeAuth();
  const todayLabel = now.toLocaleDateString("en-PH", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "Asia/Manila",
  });
  const compactTodayLabel = now.toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    timeZone: "Asia/Manila",
  });

  useEffect(() => {
    document
      .querySelector(".admin-main-content")
      ?.scrollTo({ top: 0, behavior: "auto" });
  }, [location.pathname]);

  useEffect(() => {
    const clock = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    let active = true;
    const refreshStatus = () => {
      readStoreStatus().then((status) => {
        if (active) setStoreStatus(status);
      });
    };

    refreshStatus();
    window.addEventListener("storage", refreshStatus);
    window.addEventListener("motopots-store-status-updated", refreshStatus);
    window.addEventListener("motopots-settings-updated", refreshStatus);
    return () => {
      active = false;
      window.removeEventListener("storage", refreshStatus);
      window.removeEventListener("motopots-store-status-updated", refreshStatus);
      window.removeEventListener("motopots-settings-updated", refreshStatus);
    };
  }, []);

  const logout = async () => {
    try {
      await signOut();
      showSuccess("Logged out successfully");
      navigate("/?login=admin");
    } catch {
      showSuccess("Your session has ended");
      navigate("/?login=admin");
    }
  };

  return (
    <div className="h-screen overflow-hidden bg-[#0B0B0F] text-[#F5F5F5]">
      {logoutOpen && (
        <LogoutConfirmationModal
          onCancel={() => {
            setLogoutOpen(false);
            logoutButtonRef.current?.focus();
          }}
          onConfirm={logout}
        />
      )}
      {mobileNavOpen && (
        <button
          type="button"
          aria-label="Close admin navigation"
          onClick={() => setMobileNavOpen(false)}
          className="mobile-modal-backdrop fixed inset-0 z-20 bg-black/60 lg:hidden"
        />
      )}
      <aside
        id="admin-navigation"
        className={`fixed inset-y-0 left-0 z-30 w-[248px] flex-col overflow-y-auto border-r border-white/[0.07] bg-[#111116] px-5 py-6 ${mobileNavOpen ? "flex" : "hidden"} lg:flex`}
      >
        <Link
          to="/staff"
          onClick={() => setMobileNavOpen(false)}
          className="mb-8 inline-flex flex-col leading-none no-underline"
        >
          <span className="font-display text-[1.4rem] tracking-[1px] text-[#E63946] [text-shadow:2px_2px_0_#000000]">
            MOTOPOT&apos;S
          </span>
          <span className="mt-1 self-start bg-[#22222B] px-2 py-0.5 font-display text-[0.65rem] italic text-[#F5F5F5]">
            FOOD HOUSE
          </span>
        </Link>
        <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#777781]">
          Main Navigation
        </p>
        <nav aria-label="Admin navigation" className="space-y-1">
          {navigation
            .filter(({ roles }) => roles.includes(role))
            .map(({ label, path, icon: NavigationIcon }) => {
              return (
                <NavLink
                  key={path}
                  to={path}
                  end={path === "/staff"}
                  onClick={() => setMobileNavOpen(false)}
                  className={({ isActive }) =>
                    `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm no-underline transition ${isActive ? "bg-[#E63946]/10 font-bold text-[#FF727D]" : "font-semibold text-[#A1A1AA] hover:bg-white/[0.04] hover:text-white"}`
                  }
                >
                  <NavigationIcon
                    aria-hidden="true"
                    className="h-[18px] w-[18px] shrink-0"
                    strokeWidth={1.8}
                  />
                  {label}
                </NavLink>
              );
            })}
        </nav>
        <div className="mt-auto shrink-0 space-y-1 border-t border-white/[0.08] pt-3">
          {(role === "owner" || role === "staff") && (
            <Link
              to="/staff/settings"
              onClick={() => setMobileNavOpen(false)}
              className="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold text-[#A1A1AA] no-underline transition hover:bg-white/[0.04] hover:text-white"
            >
              <Settings
                aria-hidden="true"
                className="h-[18px] w-[18px] shrink-0 text-[#A1A1AA]"
              />
              Settings
            </Link>
          )}
          <button
            ref={logoutButtonRef}
            type="button"
            onClick={() => {
              setMobileNavOpen(false);
              setLogoutOpen(true);
            }}
            className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-semibold text-[#FF929A] transition hover:bg-[#E63946]/10"
          >
            <LogOut aria-hidden="true" className="h-[18px] w-[18px] shrink-0" />
            Logout
          </button>
        </div>
      </aside>

      <div className="admin-main-content flex h-screen min-w-0 flex-col lg:ml-[248px]">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-3 sm:px-7 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open admin navigation"
              aria-controls="admin-navigation"
              aria-expanded={mobileNavOpen}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#15151C] text-[#B8B8C0] shadow-lg lg:hidden"
            >
              <Menu aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>
          <div className="ml-auto flex min-w-0 items-center gap-2 sm:gap-4">
            <div
              aria-label={`Store status: ${storeStatus === "open" ? "Open" : "Closed"}`}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-3xl border px-4 py-2 text-[10px] font-bold sm:text-xs ${storeStatus === "open" ? "border-emerald-300/25 text-emerald-300" : "border-[#FF727D]/25 text-[#FF727D]"}`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${storeStatus === "open" ? "bg-emerald-300" : "bg-[#FF727D]"}`}
              />
              {storeStatus === null ? "—" : storeStatus === "open" ? "Open" : "Closed"}
            </div>
            <p className="m-0 text-[10px] font-semibold text-[#A1A1AA] sm:hidden">
              {compactTodayLabel}
            </p>
            <p className="m-0 hidden text-xs font-semibold text-[#A1A1AA] sm:block">
              {todayLabel}
            </p>
            <NotificationCenter audience="admin" manageNotices />
          </div>
        </header>
        <div
          key={location.pathname}
          className="admin-route-content min-h-0 flex-1 px-4 py-6 pb-20 sm:px-6 lg:px-8 lg:pb-6"
        >
          <Outlet context={{ storeStatus }} />
        </div>
      </div>
    </div>
  );
}
