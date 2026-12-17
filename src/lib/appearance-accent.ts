import { useState } from "react"

export const APPEARANCE_ACCENTS = [
  { value: "forest", label: "Forest", color: "#1d7347" },
  { value: "ocean", label: "Ocean", color: "#1f4fa8" },
  { value: "ember", label: "Ember", color: "#d97757" },
] as const

const storageKey = "trekko-appearance-accent"

function findAccent(value: string | null | undefined) {
  return (
    APPEARANCE_ACCENTS.find((accent) => accent.value === value) ??
    APPEARANCE_ACCENTS[0]
  )
}

function applyAccent(value: string | null | undefined) {
  const accent = findAccent(value)
  document.documentElement.style.setProperty(
    "--appearance-accent",
    accent.color
  )
  document.documentElement.dataset.appearanceAccent = accent.value
  return accent.value
}

export function initializeAppearanceAccent() {
  let saved: string | null = null
  try {
    saved = localStorage.getItem(storageKey)
    if (saved === "violet" || saved === "teal") {
      saved = "forest"
      localStorage.setItem(storageKey, saved)
    }
  } catch {
    // Storage can be unavailable in private contexts.
  }
  applyAccent(saved)
}

export function useAppearanceAccent() {
  const [accent, setAccent] = useState(
    () => findAccent(document.documentElement.dataset.appearanceAccent).value
  )
  return [
    accent,
    (value: string) => {
      const selected = applyAccent(value)
      setAccent(selected)
      try {
        localStorage.setItem(storageKey, selected)
      } catch {
        // The selection still applies for this session.
      }
    },
  ] as const
}
