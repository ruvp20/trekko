"use client"

import * as React from "react"

// Capture before React dismisses a menu or replaces a button. Safari does not
// consistently focus buttons on pointer activation.
let lastTrigger: HTMLElement | null = null

export function rememberModalTrigger(event: MouseEvent) {
  const trigger =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>(
          'button, [role="menuitem"], [role="button"], a'
        )
      : null
  lastTrigger = trigger
  window.setTimeout(() => {
    if (lastTrigger === trigger) lastTrigger = null
  }, 250)
}

export function useModal(
  open: boolean,
  onClose: () => void,
  reduced = false,
  onAfterClose?: () => void
) {
  const dialog = React.useRef<HTMLDialogElement>(null)
  const [mounted, setMounted] = React.useState(open)
  const [shown, setShown] = React.useState(false)
  const [prevOpen, setPrevOpen] = React.useState(open)
  const opener = React.useRef<HTMLElement | null>(null)
  const motion = React.useRef<Animation | null>(null)
  const close = React.useRef(onClose)
  const afterClose = React.useRef(onAfterClose)
  React.useEffect(() => {
    close.current = onClose
    afterClose.current = onAfterClose
  })
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setMounted(true)
      setShown(false)
    }
  }

  React.useLayoutEffect(() => {
    const el = dialog.current
    if (!el) return
    const panel = el.querySelector<HTMLElement>("[data-modal-panel]")!
    const surface =
      el.querySelector<HTMLElement>("[data-modal-motion]") ?? panel
    if (open && !el.open) {
      const focused =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
      opener.current = lastTrigger?.isConnected ? lastTrigger : focused
      lastTrigger = null
      el.showModal()
      panel.focus({ preventScroll: true })
    }
    // Retarget an interrupted slide from its current position. Measure the resting
    // panel after canceling the old animation so the exit clears the viewport.
    const previous = motion.current
    const interrupted = previous?.playState === "running"
    const current = getComputedStyle(surface)
    const snapshot = { transform: current.transform, opacity: current.opacity }
    previous?.cancel()

    const rest = { transform: "none", opacity: 1 }
    const travel = Math.max(
      0,
      el.getBoundingClientRect().bottom - surface.getBoundingClientRect().top
    )
    const hidden = reduced
      ? { transform: "none", opacity: 0 }
      : { transform: `translateY(${travel}px)`, opacity: 1 }
    const from = interrupted ? snapshot : open ? hidden : rest
    const animation = surface.animate?.([from, open ? rest : hidden], {
      duration: reduced ? 100 : open ? 280 : 210,
      easing: open ? "cubic-bezier(.22,.72,.2,1)" : "cubic-bezier(.4,0,.8,.4)",
      fill: open ? "none" : "forwards",
    })
    motion.current = animation ?? null

    if (open) {
      const frame = requestAnimationFrame(() => setShown(true))
      return () => cancelAnimationFrame(frame)
    }

    const finish = () => {
      if (el.open) el.close()
      setMounted(false)
      setShown(false)
      motion.current = null
      if (opener.current?.isConnected)
        opener.current.focus({ preventScroll: true })
      afterClose.current?.()
    }
    if (!animation) {
      finish()
      return
    }
    animation.onfinish = finish
    return () => {
      animation.onfinish = null
    }
  }, [open, mounted, reduced])

  React.useEffect(() => {
    const el = dialog.current
    if (!el || !mounted) return
    const onCancel = (e: Event) => {
      e.preventDefault()
      close.current()
    }
    // Stop scrolling from leaking to the page unless it happens inside something that scrolls.
    const guard = (e: Event) => {
      let node = e.target as HTMLElement | null
      while (node && node !== el) {
        const style = getComputedStyle(node)
        if (
          /(auto|scroll)/.test(style.overflowY) &&
          node.scrollHeight > node.clientHeight
        )
          return
        node = node.parentElement
      }
      e.preventDefault()
    }
    el.addEventListener("cancel", onCancel)
    el.addEventListener("wheel", guard, { passive: false })
    el.addEventListener("touchmove", guard, { passive: false })
    return () => {
      el.removeEventListener("cancel", onCancel)
      el.removeEventListener("wheel", guard)
      el.removeEventListener("touchmove", guard)
    }
  }, [mounted])

  return { dialog, mounted: mounted || open, shown: open && shown }
}

/** Class for the full-window <dialog> both surfaces sit in. */
export const MODAL_ROOT =
  // overflow: clip, never hidden: hidden can still be scrolled, and focusing something inside
  // the off-screen panel scrolled the dialog mid-slide (the sheet's jerk on opening).
  "fixed inset-0 z-[90] m-0 h-dvh max-h-none w-screen max-w-none overflow-clip bg-transparent p-0 text-foreground outline-none backdrop:bg-transparent"

/** Dims the inactive surface and catches outside taps. */
export const SCRIM = "absolute inset-0 bg-black/55"
