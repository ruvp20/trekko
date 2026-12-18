"use client";

import * as React from "react";
import { MODAL_ROOT, SCRIM, useModal } from "./modal";
import { EASE_DRAWER, INTERACTION_FOCUS, INTERACTION_PRESS, useInteractionReducedMotion } from "./ui-interaction-motion";

export interface DialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onAfterClose?: () => void;
  onOpenChange?: (open: boolean) => void;
  /** A button that opens it. */
  trigger?: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** The body, or a function that gets `close`. */
  children?: React.ReactNode | ((api: { close: () => void }) => React.ReactNode);
  /** Buttons along the bottom, or a function that gets `close`. */
  footer?: React.ReactNode | ((api: { close: () => void }) => React.ReactNode);
  /** 400, 520 or 680px wide. */
  size?: "sm" | "md" | "lg";
  /** Press on the veil closes it. Turn off for forms that would lose work. */
  dismissible?: boolean;
  className?: string;
}

const WIDTH = { sm: 400, md: 520, lg: 680 };

export function Dialog({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  onAfterClose,
  trigger,
  title,
  description,
  children,
  footer,
  size = "md",
  dismissible = true,
  className = "",
}: DialogProps) {
  const reduced = useInteractionReducedMotion();
  const [own, setOwn] = React.useState(defaultOpen);
  const open = controlled ?? own;
  const setOpen = (next: boolean) => {
    if (controlled === undefined) setOwn(next);
    onOpenChange?.(next);
  };
  const close = () => setOpen(false);
  const { dialog, mounted, shown } = useModal(open, close, reduced, onAfterClose);
  const titleId = React.useId();
  const descId = React.useId();
  const ease = EASE_DRAWER;

  return (
    <>
      {trigger &&
        React.cloneElement(trigger, {
          "aria-haspopup": "dialog",
          onClick: (e: React.MouseEvent<HTMLElement>) => {
            trigger.props.onClick?.(e);
            setOpen(true);
          },
        })}
      {mounted && (
        <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={description ? descId : undefined} className={MODAL_ROOT}>
          <div
            className={SCRIM}
            onClick={() => dismissible && close()}
            style={{ opacity: shown ? 1 : 0, transition: `opacity ${shown ? 280 : 220}ms ${ease}` }}
          />
          <div className="pointer-events-none absolute inset-0 flex items-end justify-center p-3 sm:items-center sm:p-6">
            <div
              data-modal-panel=""
              tabIndex={-1}
              className={`pointer-events-auto relative flex min-h-0 max-h-[min(85dvh,760px)] w-full flex-col overflow-clip rounded-[22px] border border-[var(--border-overlay)] bg-[var(--surface-dialog)] shadow-[var(--shadow-dialog)] outline-none ${className}`}
              style={{
                maxWidth: WIDTH[size],
              }}
            >
              <div className="flex shrink-0 items-start gap-4 px-6 pb-2 pt-5">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <h2 id={titleId} className="text-[16px] font-semibold tracking-[-0.01em] text-foreground">
                    {title}
                  </h2>
                  {description && (
                    <p id={descId} className="text-[13.5px] leading-relaxed text-muted-foreground">
                      {description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={close}
                  className={`-mr-2 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground cursor-pointer hover:bg-accent hover:text-foreground ${INTERACTION_PRESS} ${INTERACTION_FOCUS}`}
                >
                  <svg viewBox="0 0 16 16" fill="none" className="size-3.5">
                    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
              {children !== undefined && (
                <div data-modal-scroll="" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-none px-6 py-2 text-[13.5px] leading-relaxed text-foreground">
                  <div className="flow-root overflow-clip [overflow-clip-margin:4px]">
                    {typeof children === "function" ? children({ close }) : children}
                  </div>
                </div>
              )}
              {footer !== undefined && (
                <div className="flex shrink-0 flex-col-reverse gap-2 px-6 pb-5 pt-4 sm:flex-row sm:justify-end">{typeof footer === "function" ? footer({ close }) : footer}</div>
              )}
              {footer === undefined && <div className="h-4 shrink-0" />}
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}

export default Dialog;
