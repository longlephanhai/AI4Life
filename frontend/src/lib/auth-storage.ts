import type { StaffUser } from "@/lib/types"

const TOKEN_KEY = "signbridge_staff_token"
const STAFF_KEY = "signbridge_staff_user"

type AuthListener = () => void
const listeners = new Set<AuthListener>()

export interface StoredAuthState {
  token: string | null
  staff: StaffUser | null
}

let cachedState: StoredAuthState | null = null

function readStorage(): StoredAuthState {
  if (typeof window === "undefined") {
    return { token: null, staff: null }
  }
  try {
    const token = window.sessionStorage.getItem(TOKEN_KEY)
    const rawStaff = window.sessionStorage.getItem(STAFF_KEY)
    const staff = rawStaff ? (JSON.parse(rawStaff) as StaffUser) : null
    if (!token || !staff) return { token: null, staff: null }
    return { token, staff }
  } catch {
    return { token: null, staff: null }
  }
}

export function getAuthState(): StoredAuthState {
  if (!cachedState) {
    cachedState = readStorage()
  }
  return cachedState
}

export function getAuthToken(): string | null {
  return getAuthState().token
}

export function setAuthSession(token: string, staff: StaffUser): void {
  cachedState = { token, staff }
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(TOKEN_KEY, token)
      window.sessionStorage.setItem(STAFF_KEY, JSON.stringify(staff))
    } catch {
      // ignore storage quota errors
    }
  }
  listeners.forEach((fn) => fn())
}

export function clearAuthSession(): void {
  cachedState = { token: null, staff: null }
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(TOKEN_KEY)
      window.sessionStorage.removeItem(STAFF_KEY)
    } catch {
      // ignore storage errors
    }
  }
  listeners.forEach((fn) => fn())
}

export function subscribeAuthState(listener: AuthListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

