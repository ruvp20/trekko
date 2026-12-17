"use client"

import createGlobe, { type COBEOptions } from "cobe"
import { useEffect, useRef } from "react"
import { useTheme } from "@/lib/theme"
import { cn } from "@/lib/utils"
import { Earth } from "lucide-react"

const markers: COBEOptions["markers"] = [
  { location: [14.5995, 120.9842], size: 0.035 },
  { location: [19.076, 72.8777], size: 0.06 },
  { location: [23.8103, 90.4125], size: 0.04 },
  { location: [30.0444, 31.2357], size: 0.05 },
  { location: [39.9042, 116.4074], size: 0.045 },
  { location: [-23.5505, -46.6333], size: 0.05 },
  { location: [19.4326, -99.1332], size: 0.055 },
  { location: [40.7128, -74.006], size: 0.055 },
  { location: [34.6937, 135.5022], size: 0.05 },
  { location: [41.0082, 28.9784], size: 0.05 },
  { location: [51.5, -0.12], size: 0.04 },
]

export function Globe({
  className,
  config,
}: {
  className?: string
  config?: Partial<COBEOptions>
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drag = useRef<number | null>(null)
  const rotation = useRef(config?.phi ?? 4.8)
  const { isDark } = useTheme()
  const dark = useRef(isDark)
  useEffect(() => {
    dark.current = isDark
  }, [isDark])

  useEffect(() => {
    const canvas = canvasRef.current!
    const reduced = matchMedia("(prefers-reduced-motion: reduce)")
    canvas.hidden = false
    let size = canvas.offsetWidth * 2
    let last = performance.now()
    let globe: ReturnType<typeof createGlobe>
    try {
      globe = createGlobe(canvas, {
        width: size,
        height: size,
        devicePixelRatio: 2,
        phi: rotation.current,
        theta: 0.27,
        dark: 0,
        diffuse: 0.6,
        mapSamples: 28000,
        mapBrightness: 3,
        baseColor: [0.93, 0.93, 0.93],
        glowColor: [0.96, 0.96, 0.96],
        markerColor: [0.125, 0.36, 0.26],
        markers,
        ...config,
        onRender(state) {
          const now = performance.now()
          if (drag.current === null && !reduced.matches)
            rotation.current += Math.min(now - last, 50) * 0.00011
          last = now
          state.phi = rotation.current
          state.width = state.height = size
          state.dark = config?.dark ?? Number(dark.current)
          state.glowColor =
            config?.glowColor ??
            (dark.current ? [10 / 255, 14 / 255, 11 / 255] : [0.96, 0.96, 0.96])
          state.markerColor =
            config?.markerColor ??
            (dark.current ? [134 / 255, 214 / 255, 168 / 255] : [0.125, 0.36, 0.26])
          config?.onRender?.(state)
        },
      })
    } catch {
      canvas.hidden = true
      return
    }
    const resize = new ResizeObserver(() => {
      size = canvas.offsetWidth * 2
    })
    resize.observe(canvas)
    const visibility = new IntersectionObserver(([entry]) =>
      globe.toggle(entry.isIntersecting)
    )
    visibility.observe(canvas)
    return () => {
      resize.disconnect()
      visibility.disconnect()
      globe.destroy()
    }
  }, [config])

  return (
    <div className={cn("relative aspect-square", className)} aria-hidden>
      <canvas
        ref={canvasRef}
        className="size-full cursor-grab touch-pan-y active:cursor-grabbing"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = e.clientX
        }}
        onPointerMove={(e) => {
          if (drag.current !== null) {
            rotation.current += (e.clientX - drag.current) / 160
            drag.current = e.clientX
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
      />
      <Earth
        className="absolute inset-[10%] hidden size-[80%] text-primary"
        strokeWidth={0.3}
      />
    </div>
  )
}
