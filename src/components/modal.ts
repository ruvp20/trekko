"use client"

import * as React from "react"

// Capture before React dismisses a menu or replaces a button. Safari does not
// consistently focus buttons on pointer activation.
type Origin = { element: HTMLElement; rect: DOMRect }
let activation: Origin | undefined

export function rememberModalOrigin(event: MouseEvent) {
  const element =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>(
          'button, [role="menuitem"], [role="button"], a'
        )
      : null
  if (!element) return
  const source = { element, rect: element.getBoundingClientRect() }
  activation = source
  window.setTimeout(() => {
    if (activation === source) activation = undefined
  }, 250)
}

function panelFrames(panel: HTMLElement, origin?: Origin): Keyframe[] {
  const bounds = panel.getBoundingClientRect()
  const live = origin?.element.getBoundingClientRect()
  const rect = live?.width ? live : origin?.rect
  if (!rect || !bounds.width || !bounds.height) {
    return [
      { opacity: 0, transform: "scale(.95)" },
      { opacity: 1, transform: "none" },
    ]
  }
  const dx = rect.left + rect.width / 2 - bounds.left - bounds.width / 2
  const dy = rect.top + rect.height / 2 - bounds.top - bounds.height / 2
  const horizontal = Math.abs(dx) > Math.abs(dy)
  const width = Math.min(0.55, rect.width / bounds.width)
  const height = Math.min(0.35, rect.height / bounds.height)
  // Tip the edge nearest the trigger away while the opposite edge unfurls.
  const tilt = horizontal
    ? `rotateY(${Math.sign(dx) * 32}deg)`
    : `rotateX(${-Math.sign(dy) * 32}deg)`
  const stretch = horizontal ? "scale(.68,.39)" : "scale(.39,.68)"
  return [
    {
      opacity: 0,
      transform: `translate(${dx}px,${dy}px) scale(${width},${height})`,
    },
    {
      offset: 0.38,
      opacity: 0.92,
      transform: `translate(${dx * 0.54}px,${dy * 0.54}px) ${stretch} perspective(720px) ${tilt}`,
    },
    { opacity: 1, transform: "none" },
  ]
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
  const origin = React.useRef<Origin | undefined>(undefined)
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
      origin.current =
        activation ??
        (focused?.matches('button, [role="button"]')
          ? { element: focused, rect: focused.getBoundingClientRect() }
          : undefined)
      activation = undefined
      opener.current = origin.current?.element.isConnected
        ? origin.current.element
        : focused
      el.showModal()
      panel.focus({ preventScroll: true })
    }
    const duration = reduced ? 140 : open ? 480 : 360
    if (surface.animate) {
      const previous = motion.current
      if (!open && previous?.playState === "running") {
        previous.effect?.updateTiming({ fill: "both" })
        previous.reverse()
        previous.updatePlaybackRate(-1.5)
      } else {
        previous?.cancel()
        const frames = reduced
          ? [{ opacity: 0 }, { opacity: 1 }]
          : panelFrames(surface, origin.current)
        motion.current = surface.animate(frames, {
          duration,
          direction: open ? "normal" : "reverse",
          easing: reduced ? "linear" : "cubic-bezier(.24,.72,.24,1)",
          fill: open ? "none" : "both",
        })
      }
    }
    if (open) {
      const frame = requestAnimationFrame(() => setShown(true))
      return () => cancelAnimationFrame(frame)
    }
    const timer = window.setTimeout(() => {
      if (el.open) el.close()
      afterClose.current?.()
      motion.current = null
      origin.current = undefined
      setMounted(false)
      setShown(false)
      opener.current?.focus?.({ preventScroll: true })
    }, duration)
    return () => window.clearTimeout(timer)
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
