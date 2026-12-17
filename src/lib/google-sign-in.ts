import type { AuthUser } from "@/lib/cloud-api"

const storageKey = "trekko-google-sign-in"
const pendingLifetime = 10 * 60_000
export const GOOGLE_SIGN_IN_STARTED = "trekko:google-sign-in-started"

type PendingSignIn = { state: string; proof: string; startedAt: number }

export function clearPendingGoogleSignIn() {
  try {
    sessionStorage.removeItem(storageKey)
  } catch {
    // Normal same-window sign-in can still use the session cookie.
  }
}

export function readPendingGoogleSignIn(): PendingSignIn | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null"
    ) as PendingSignIn | null
    if (value && Date.now() - value.startedAt < pendingLifetime) return value
  } catch {
    return null
  }
  clearPendingGoogleSignIn()
  return null
}

export async function prepareGoogleSignIn(
  joinCode: string,
  requiresHandoff: boolean
) {
  const query = new URLSearchParams()
  if (joinCode) query.set("join", joinCode)
  const response = await fetch(`/api/auth/google?${query}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  })
  const result = (await response.json()) as {
    authorizationUrl?: string
    state?: string
    proof?: string
    error?: string
  }
  if (
    !response.ok ||
    !result.authorizationUrl ||
    !result.state ||
    !result.proof
  ) {
    throw new Error(result.error ?? "Could not open Google sign-in. Try again.")
  }
  try {
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({
        state: result.state,
        proof: result.proof,
        startedAt: Date.now(),
      })
    )
    window.dispatchEvent(new Event(GOOGLE_SIGN_IN_STARTED))
  } catch {
    if (requiresHandoff)
      throw new Error("Open Trekko in a browser tab to finish Google sign-in.")
  }
  return result.authorizationUrl
}

export async function claimGoogleSignIn(
  pending: PendingSignIn
): Promise<AuthUser | "expired" | null> {
  try {
    const response = await fetch("/api/auth/google/claim", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: pending.state, proof: pending.proof }),
    })
    if (response.status === 410) return "expired"
    if (!response.ok || response.status === 202) return null
    const result = (await response.json()) as { user?: AuthUser }
    return result.user ?? null
  } catch {
    return null
  }
}
