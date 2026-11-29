import { useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound, LoaderCircle, Pencil, UserRound } from "lucide-react";
import { supabase } from "../../utils/supabase";
import { useEmployeeAuth } from "../../auth/employeeAuthContext";
import { getCustomerPasswordError } from "../../utils/customerPassword";
import { showError, showSuccess } from "../../utils/swal";

const fieldClass =
  "min-h-11 w-full rounded-xl border border-white/[0.1] bg-[#0f0f15] px-3 text-sm text-white outline-none transition focus:border-[#E63946]";
const initialPasswordForm = {
  currentPassword: "",
  password: "",
  confirmPassword: "",
};

function AccountModal({ account, mode, onClose, onSaved }) {
  const [username, setUsername] = useState(account.username || "");
  const [passwords, setPasswords] = useState(initialPasswordForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const isUsername = mode === "username";
  const isSelf = account.isCurrentUser;

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError("");

    if (isUsername) {
      const normalized = username.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(normalized)) {
        setError(
          "Username must be 3–64 characters and use only letters, numbers, dots, underscores, or hyphens.",
        );
        return;
      }
    } else {
      const passwordError = getCustomerPasswordError(passwords.password);
      if (passwordError) {
        setError(passwordError);
        return;
      }
      if (passwords.password !== passwords.confirmPassword) {
        setError("Password confirmation does not match.");
        return;
      }
      if (isSelf && !passwords.currentPassword) {
        setError("Enter your current password to continue.");
        return;
      }
    }

    setSaving(true);
    try {
      const { data, error: functionError } = await supabase.functions.invoke(
        "employee-account-management",
        {
          body: isUsername
            ? {
                action: "update-username",
                targetEmployeeId: account.employee_id,
                username: username.trim(),
              }
            : {
                action: isSelf ? "change-password" : "reset-staff-password",
                targetEmployeeId: account.employee_id,
                currentPassword: passwords.currentPassword,
                password: passwords.password,
              },
        },
      );
      if (functionError) throw functionError;
      if (!data?.success)
        throw new Error(data?.error || "The account could not be updated.");
      showSuccess(
        isUsername
          ? "Username updated successfully"
          : "Password updated successfully",
      );
      onSaved(data.account || account);
      onClose();
    } catch (requestError) {
      const message =
        requestError?.context?.error ||
        requestError?.message ||
        "The account could not be updated.";
      setError(message);
      showError("Account update failed", message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="mobile-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-white/10 bg-[#15151C] p-5 shadow-2xl shadow-black/50"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-white">
              Change {isUsername ? "Username" : "Password"}
            </h2>
            <p className="mt-1 text-sm text-[#A1A1AA]">
              {account.username} · {account.role}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-2xl leading-none text-[#A1A1AA] hover:text-white"
          >
            &times;
          </button>
        </div>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {isUsername ? (
            <label className="block text-sm font-semibold text-[#D1D1D6]">
              New username
              <input
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className={`${fieldClass} mt-1.5`}
                autoComplete="username"
                required
              />
            </label>
          ) : (
            <>
              {isSelf && (
                <label className="block text-sm font-semibold text-[#D1D1D6]">
                  Current password
                  <input
                    type="password"
                    value={passwords.currentPassword}
                    onChange={(event) =>
                      setPasswords((current) => ({
                        ...current,
                        currentPassword: event.target.value,
                      }))
                    }
                    className={`${fieldClass} mt-1.5`}
                    autoComplete="current-password"
                    required
                  />
                </label>
              )}
              <label className="block text-sm font-semibold text-[#D1D1D6]">
                New password
                <input
                  type="password"
                  value={passwords.password}
                  onChange={(event) =>
                    setPasswords((current) => ({
                      ...current,
                      password: event.target.value,
                    }))
                  }
                  className={`${fieldClass} mt-1.5`}
                  autoComplete="new-password"
                  required
                />
              </label>
              <label className="block text-sm font-semibold text-[#D1D1D6]">
                Confirm password
                <input
                  type="password"
                  value={passwords.confirmPassword}
                  onChange={(event) =>
                    setPasswords((current) => ({
                      ...current,
                      confirmPassword: event.target.value,
                    }))
                  }
                  className={`${fieldClass} mt-1.5`}
                  autoComplete="new-password"
                  required
                />
              </label>
            </>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-xl bg-rose-500/10 p-3 text-sm text-rose-200"
            >
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 px-4 py-2 text-sm font-semibold text-[#C5C5CE]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#E63946] px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
            >
              {saving && <LoaderCircle className="h-4 w-4 animate-spin" />}Save
              changes
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export default function AdminAccountManagement() {
  const { role, employee } = useEmployeeAuth();
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modal, setModal] = useState(null);

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data, error: functionError } = await supabase.functions.invoke(
        "employee-account-management",
        { body: { action: "list" } },
      );
      if (functionError) throw functionError;
      if (!data?.success || !Array.isArray(data.accounts))
        throw new Error(data?.error || "Accounts could not be loaded.");
      setAccounts(data.accounts);
    } catch (requestError) {
      setError(
        requestError?.context?.error ||
          requestError?.message ||
          "Accounts could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const ownAccount = useMemo(
    () =>
      accounts.find((account) => account.isCurrentUser) || {
        employee_id: employee?.employee_id,
        username: employee?.username || "",
        role,
        status: employee?.status || "active",
        isCurrentUser: true,
      },
    [accounts, employee, role],
  );
  const visibleAccounts = role === "owner" ? accounts : [ownAccount];

  const handleSaved = (updated) => {
    setAccounts((current) =>
      current.map((account) =>
        account.employee_id === updated.employee_id
          ? { ...account, ...updated }
          : account,
      ),
    );
  };

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-white/[0.08] bg-[#14141b] p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E63946]/10 text-[#FF727D]">
            <UserRound className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-lg font-bold text-white">Account Management</h2>
            <p className="mt-1 text-sm text-[#A1A1AA]">
              Manage your employee login credentials.
            </p>
          </div>
        </div>
      </div>
      {loading ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#14141b] p-5 text-sm text-[#A1A1AA]">
          Loading accounts...
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/20 bg-rose-500/[0.06] p-5 text-sm text-rose-200"
        >
          {error}
          <button
            type="button"
            onClick={() => void loadAccounts()}
            className="ml-3 underline"
          >
            Retry
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleAccounts.map((account) => (
            <article
              key={account.employee_id}
              className="rounded-2xl border border-white/[0.08] bg-[#14141b] p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h3 className="font-bold text-white">
                    {account.name || account.username}
                  </h3>
                  <p className="mt-1 text-sm text-[#A1A1AA]">
                    Username:{" "}
                    <span className="text-[#D1D1D6]">{account.username}</span>
                  </p>
                  <p className="mt-1 text-sm text-[#A1A1AA]">
                    Role:{" "}
                    <span className="capitalize text-[#D1D1D6]">
                      {account.role}
                    </span>{" "}
                    · Status:{" "}
                    <span className="capitalize text-[#D1D1D6]">
                      {account.status}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setModal({ account, mode: "username" })}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-xs font-semibold text-[#D1D1D6]"
                  >
                    <Pencil className="h-4 w-4" />
                    Username
                  </button>
                  <button
                    type="button"
                    onClick={() => setModal({ account, mode: "password" })}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-xs font-semibold text-[#D1D1D6]"
                  >
                    <KeyRound className="h-4 w-4" />
                    Password
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      {modal && (
        <AccountModal
          {...modal}
          onClose={() => setModal(null)}
          onSaved={handleSaved}
        />
      )}
    </section>
  );
}
