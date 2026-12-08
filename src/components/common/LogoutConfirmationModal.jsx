import { useEffect, useRef, useState } from "react";
import { LogOut, X } from "lucide-react";
import {
  modalActionsClass,
  modalDescriptionClass,
  modalOverlayClass,
  modalPanelClass,
  modalPrimaryButtonClass,
  modalSecondaryButtonClass,
  modalTitleClass,
} from "./ModalShell";

export default function LogoutConfirmationModal({ onCancel, onConfirm }) {
  const [closing, setClosing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    closeButtonRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !closing) setClosing(true);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closing]);

  const closeModal = () => {
    if (closing) return;
    setConfirmed(false);
    setClosing(true);
  };

  const confirmLogout = () => {
    if (closing) return;
    setConfirmed(true);
    setClosing(true);
  };

  const finishAnimation = (event) => {
    if (event.target !== event.currentTarget || !closing) return;
    if (confirmed) onConfirm();
    else onCancel();
  };

  return (
    <div
      className={`logout-modal-overlay ${modalOverlayClass} ${closing ? "is-closing pointer-events-none" : ""}`}
      onAnimationEnd={finishAnimation}
    >
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="logout-modal-title"
        aria-describedby="logout-modal-description"
            className={`logout-modal-panel ${modalPanelClass} text-center`}
      >
        <button
          ref={closeButtonRef}
          type="button"
          onClick={closeModal}
          aria-label="Close logout confirmation"
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-lg text-[#A1A1AA] transition hover:bg-white/[0.06] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF4D5A]"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>

        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#FF4D5A]/10 text-[#FF4D5A]">
          <LogOut aria-hidden="true" className="h-5 w-5" strokeWidth={1.8} />
        </div>
        <h2
          id="logout-modal-title"
          className={modalTitleClass}
        >
          Confirm Logout
        </h2>
        <p
          id="logout-modal-description"
          className={modalDescriptionClass}
        >
          Are you sure you want to log out of your account? You will need to
          sign in again to access the system.
        </p>
        <div className={modalActionsClass}>
          <button
            type="button"
            onClick={closeModal}
            className={modalSecondaryButtonClass}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirmLogout}
            className={modalPrimaryButtonClass}
          >
            <LogOut aria-hidden="true" className="h-4 w-4" />
            Log Out
          </button>
        </div>
      </section>
    </div>
  );
}
