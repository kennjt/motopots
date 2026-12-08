import { useEffect, useId, useRef } from "react";

export const modalOverlayClass =
  "mobile-modal-backdrop fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-black/65 p-4 backdrop-blur-[2px] sm:p-6";
export const modalPanelClass =
  "relative w-full max-w-[25rem] rounded-2xl border border-[#292930] bg-[#15151B] p-5 text-white shadow-[0_16px_48px_rgba(0,0,0,0.42)] sm:p-6";
export const modalTitleClass =
  "m-0 px-8 font-heading text-xl font-bold tracking-tight text-white sm:text-2xl";
export const modalDescriptionClass =
  "mx-auto mb-0 mt-2 max-w-[22rem] text-sm leading-6 text-[#A1A1AA]";
export const modalActionsClass = "mt-6 flex justify-center gap-3";
export const modalSecondaryButtonClass =
  "min-h-11 min-w-0 flex-1 rounded-xl border border-[#292930] bg-[#1B1B22] px-4 text-sm font-bold text-[#D4D4D8] transition hover:bg-[#22222B] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF4D5A] sm:max-w-36";
export const modalPrimaryButtonClass =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-[#FF4D5A] px-4 text-sm font-bold text-white shadow-sm shadow-[#FF4D5A]/20 transition hover:bg-[#E63946] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF929A] sm:max-w-36";

export default function ModalShell({
  title,
  description,
  icon,
  children,
  actions,
  onClose,
  role = "dialog",
  labelledBy,
  describedBy,
  className = "",
  overlayClassName = "",
  closeOnBackdrop = false,
}) {
  const generatedId = useId();
  const titleId = labelledBy || `${generatedId}-title`;
  const descriptionId =
    describedBy || (description ? `${generatedId}-description` : undefined);
  const firstFocusableRef = useRef(null);

  useEffect(() => {
    firstFocusableRef.current?.focus();
  }, []);

  return (
    <div
      className={`${modalOverlayClass} ${overlayClassName}`}
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget)
          onClose?.();
      }}
    >
      <section
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className={`${modalPanelClass} ${className}`}
      >
        {onClose && (
          <button
            ref={firstFocusableRef}
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-lg text-[#A1A1AA] transition hover:bg-white/[0.06] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF4D5A]"
          >
            <span aria-hidden="true" className="text-xl leading-none">
              ×
            </span>
          </button>
        )}
        {icon && (
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#FF4D5A]/10 text-[#FF4D5A]">
            {icon}
          </div>
        )}
        <h2 id={titleId} className={modalTitleClass}>
          {title}
        </h2>
        {description && (
          <p id={descriptionId} className={modalDescriptionClass}>
            {description}
          </p>
        )}
        {children}
        {actions && <div className={modalActionsClass}>{actions}</div>}
      </section>
    </div>
  );
}
