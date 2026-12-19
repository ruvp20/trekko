import type { AuthUser } from "@/lib/cloud-api"

const storageKey = "trekko-google-sign-in"
const pendingLifetime = 10 * 60_000
export const GOOGLE_SIGN_IN_STARTED = "trekko:google-sign-in-started"
export const GOOGLE_SIGN_IN_FINISHED = "trekko:google-sign-in-finished"

const failureMessages: Record<string, string> = {
  cancelled: "Google sign-in was cancelled.",
  unavailable: "Google sign-in is not configured on this site.",
  expired: "This Google sign-in attempt expired. Start a new one in Trekko.",
  provider:
    "Trekko could not complete Google’s token exchange. Try again in a moment.",
  configuration: "Google rejected Trekko’s sign-in settings.",
  grant:
    "Google rejected this sign-in code. Start a fresh sign-in from Trekko.",
  callback:
    "Google returned without a sign-in code. Open Trekko directly in Chrome or Safari.",
  browser:
    "Google blocked sign-in in this browser. Open Trekko directly in Chrome or Safari.",
  account:
    "This Google account restricts sign-in to Trekko. Try a personal Google account.",
  profile: "Google signed in but did not return your profile.",
  storage: "Trekko could not save the Google account. Try again in a moment.",
}

export function googleSignInFailure(stage: string) {
  return Object.hasOwn(failureMessages, stage)
    ? failureMessages[stage]
    : undefined
}

type PendingSignIn = { state: string; proof: string; startedAt: number }
export type PreparedGoogleSignIn = PendingSignIn & { authorizationUrl: string }

export function clearPendingGoogleSignIn() {
  try {
    const existed = sessionStorage.getItem(storageKey) !== null
    sessionStorage.removeItem(storageKey)
    if (existed) window.dispatchEvent(new Event(GOOGLE_SIGN_IN_FINISHED))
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
  signal?: AbortSignal,
  handoff = false
): Promise<PreparedGoogleSignIn> {
  const query = new URLSearchParams()
  if (joinCode) query.set("join", joinCode)
  if (handoff) query.set("handoff", "1")
  const response = await fetch(`/api/auth/google?${query}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    signal,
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
  return {
    authorizationUrl: result.authorizationUrl,
    state: result.state,
    proof: result.proof,
    startedAt: Date.now(),
  }
}

export function beginGoogleSignIn(prepared: PreparedGoogleSignIn, requiresHandoff: boolean) {
  if (Date.now() - prepared.startedAt >= pendingLifetime)
    throw new Error("This sign-in attempt expired. Try again.")
  try {
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({
        state: prepared.state,
        proof: prepared.proof,
        startedAt: prepared.startedAt,
      })
    )
    window.dispatchEvent(new Event(GOOGLE_SIGN_IN_STARTED))
  } catch {
    if (requiresHandoff)
      throw new Error("Open Trekko in a browser tab to finish Google sign-in.")
  }
  return prepared.authorizationUrl
}

export async function claimGoogleSignIn(
  pending: PendingSignIn
): Promise<{ user: AuthUser } | { failure: string } | null> {
  try {
    const response = await fetch("/api/auth/google/claim", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: pending.state, proof: pending.proof }),
    })
    if (response.status === 410) return { failure: "expired" }
    if (!response.ok) return null
    const result = (await response.json()) as {
      user?: AuthUser
      stage?: string
    }
    if (result.user) return { user: result.user }
    if (result.stage && googleSignInFailure(result.stage))
      return { failure: result.stage }
    return null
  } catch {
    return null
  }
}
