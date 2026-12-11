const KIOSK_LOCAL_KEY = "signbridge_kiosk_id"
const KIOSK_TAB_KEY = "signbridge_tab_kiosk_id"

export function normalizeKioskId(raw: string | null | undefined): string {
  const cleaned = (raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return cleaned || "MAY-1"
}

export function formatKioskLabel(kioskId: string | null | undefined): string {
  const norm = normalizeKioskId(kioskId)
  if (norm === "MAY-1") return "Máy 1"
  if (norm === "MAY-2") return "Máy 2"
  if (norm === "MAY-3") return "Máy 3"
  return norm
}

export function getDefaultKioskIdForRoom(roomName?: string | null): string {
  const r = (roomName ?? "").toLowerCase()
  if (r.includes("quầy") && r.includes("2")) return "MAY-2"
  if (r.includes("nội 1") || r.includes("noi 1")) return "MAY-3"
  if (r.includes("quầy") && r.includes("1")) return "MAY-1"
  return "MAY-1"
}

export function resolveInitialKioskId(): string {
  if (typeof window === "undefined") return "MAY-1"
  const params = new URLSearchParams(window.location.search)
  const fromQuery = params.get("kiosk")?.trim()
  if (fromQuery) {
    const norm = normalizeKioskId(fromQuery)
    try {
      window.sessionStorage.setItem(KIOSK_TAB_KEY, norm)
      if (!window.localStorage.getItem(KIOSK_LOCAL_KEY)) {
        window.localStorage.setItem(KIOSK_LOCAL_KEY, norm)
      }
    } catch {
      // ignore storage errors
    }
    return norm
  }
  try {
    const fromTab = window.sessionStorage.getItem(KIOSK_TAB_KEY)
    if (fromTab) return normalizeKioskId(fromTab)
    const fromLocal = window.localStorage.getItem(KIOSK_LOCAL_KEY)
    if (fromLocal) return normalizeKioskId(fromLocal)
  } catch {
    // ignore storage errors
  }
  return "MAY-1"
}

export function isKioskSetupMode(): boolean {
  if (typeof window === "undefined") return false
  const params = new URLSearchParams(window.location.search)
  return params.get("setup") === "1"
}

export function saveKioskId(raw: string): string {
  const norm = normalizeKioskId(raw)
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(KIOSK_TAB_KEY, norm)
      window.localStorage.setItem(KIOSK_LOCAL_KEY, norm)
    } catch {
      // ignore storage errors
    }
  }
  return norm
}
