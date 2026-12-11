const { app, BrowserWindow, dialog, ipcMain, screen, session } = require("electron")
const { spawn } = require("node:child_process")
const fs = require("node:fs")
const http = require("node:http")
const net = require("node:net")
const os = require("node:os")
const path = require("node:path")

const REPO_ROOT = path.resolve(__dirname, "..")
const BACKEND_DIR = path.join(REPO_ROOT, "backend")
const FRONTEND_DIST_DIR = path.join(REPO_ROOT, "frontend", "dist")
const PRELOAD_PATH = path.join(__dirname, "preload.cjs")

function resolveDesktopMode() {
  const modeArg = process.argv.find((arg) => arg.startsWith("--mode="))
  const raw = (modeArg ? modeArg.slice("--mode=".length) : process.env.SIGNBRIDGE_MODE || "")
    .trim()
    .toLowerCase()
  if (raw === "reception" || raw === "staff") return "reception"
  if (raw === "kiosk" || raw === "patient") return "kiosk"
  if (raw === "demo4" || process.env.SIGNBRIDGE_DEMO_MULTI === "1") return "demo4"
  return "unified"
}

function resolveInitialKioskId() {
  const kioskArg = process.argv.find((arg) => arg.startsWith("--kiosk="))
  const raw = kioskArg ? kioskArg.slice("--kiosk=".length) : process.env.SIGNBRIDGE_KIOSK_ID || "MAY-1"
  return (raw || "MAY-1").trim().toUpperCase()
}

const DEFAULT_PORT = Number(process.env.SIGNBRIDGE_PORT || 8000)
const DESKTOP_MODE = resolveDesktopMode()
const INITIAL_KIOSK_ID = resolveInitialKioskId()
const BACKEND_LOCK_PATH = path.join(os.tmpdir(), `signbridge-backend-${DEFAULT_PORT}.lock`)

if (DESKTOP_MODE === "reception") {
  app.setPath("userData", path.join(app.getPath("appData"), "signbridge-desktop-reception"))
} else if (DESKTOP_MODE === "kiosk") {
  app.setPath(
    "userData",
    path.join(app.getPath("appData"), `signbridge-desktop-kiosk-${INITIAL_KIOSK_ID.toLowerCase()}`),
  )
} else if (DESKTOP_MODE === "demo4") {
  app.setPath("userData", path.join(app.getPath("appData"), "signbridge-desktop-demo4"))
}

let backendProc = null
let backendBaseUrl = `http://127.0.0.1:${DEFAULT_PORT}`
let staffWindow = null
let patientWindow = null
const demoPatientWindows = new Map()
let activePatientKioskId = INITIAL_KIOSK_ID
let isQuitting = false

function checkHealth(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/health`, { timeout: 1200 }, (res) => {
      let body = ""
      res.on("data", (chunk) => {
        body += chunk
      })
      res.on("end", () => {
        if (res.statusCode !== 200) {
          resolve(false)
          return
        }
        try {
          const parsed = JSON.parse(body)
          resolve(Boolean(parsed && parsed.status === "ok" && "ai_engine" in parsed))
        } catch {
          resolve(false)
        }
      })
    })
    req.on("error", () => resolve(false))
    req.on("timeout", () => {
      req.destroy()
      resolve(false)
    })
  })
}

function findAvailablePort(preferredPort) {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on("error", () => {
      const fallback = net.createServer()
      fallback.unref()
      fallback.on("error", reject)
      fallback.listen(0, "127.0.0.1", () => {
        const addr = fallback.address()
        const port = typeof addr === "object" && addr ? addr.port : preferredPort
        fallback.close(() => resolve(port))
      })
    })
    server.listen(preferredPort, "127.0.0.1", () => {
      const addr = server.address()
      const port = typeof addr === "object" && addr ? addr.port : preferredPort
      server.close(() => resolve(port))
    })
  })
}

function resolvePythonCommand() {
  if (process.env.SIGNBRIDGE_PYTHON && fs.existsSync(process.env.SIGNBRIDGE_PYTHON)) {
    return { cmd: process.env.SIGNBRIDGE_PYTHON, argsPrefix: ["-m", "uvicorn"] }
  }
  const unixPython = path.join(REPO_ROOT, ".venv", "bin", "python")
  if (fs.existsSync(unixPython)) {
    return { cmd: unixPython, argsPrefix: ["-m", "uvicorn"] }
  }
  const winPython = path.join(REPO_ROOT, ".venv", "Scripts", "python.exe")
  if (fs.existsSync(winPython)) {
    return { cmd: winPython, argsPrefix: ["-m", "uvicorn"] }
  }
  return {
    cmd: process.platform === "win32" ? "python" : "python3",
    argsPrefix: ["-m", "uvicorn"],
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return Boolean(err && err.code === "EPERM")
  }
}

function tryAcquireBackendLock() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(
        BACKEND_LOCK_PATH,
        JSON.stringify({ pid: process.pid, startedAt: Date.now() }),
        { flag: "wx" },
      )
      return true
    } catch (err) {
      if (!err || err.code !== "EEXIST") return false
      try {
        const raw = fs.readFileSync(BACKEND_LOCK_PATH, "utf-8")
        const parsed = JSON.parse(raw)
        const expired = Date.now() - Number(parsed.startedAt || 0) > 60000
        if (!isProcessAlive(parsed.pid) || expired) {
          fs.unlinkSync(BACKEND_LOCK_PATH)
          continue
        }
      } catch {
        try {
          fs.unlinkSync(BACKEND_LOCK_PATH)
          continue
        } catch {
          return false
        }
      }
      return false
    }
  }
  return false
}

function releaseBackendLock() {
  try {
    const raw = fs.readFileSync(BACKEND_LOCK_PATH, "utf-8")
    const parsed = JSON.parse(raw)
    if (parsed && parsed.pid === process.pid) {
      fs.unlinkSync(BACKEND_LOCK_PATH)
    }
  } catch {
    // ignore
  }
}

async function ensureBackendRunning() {
  if (await checkHealth(DEFAULT_PORT)) {
    backendBaseUrl = `http://127.0.0.1:${DEFAULT_PORT}`
    return
  }

  let hasLock = tryAcquireBackendLock()
  if (!hasLock) {
    const waitDeadline = Date.now() + 45000
    while (Date.now() < waitDeadline) {
      if (await checkHealth(DEFAULT_PORT)) {
        backendBaseUrl = `http://127.0.0.1:${DEFAULT_PORT}`
        return
      }
      if (!fs.existsSync(BACKEND_LOCK_PATH)) {
        hasLock = tryAcquireBackendLock()
        if (hasLock) break
      }
      await new Promise((r) => setTimeout(r, 400))
    }
    if (!hasLock && (await checkHealth(DEFAULT_PORT))) {
      backendBaseUrl = `http://127.0.0.1:${DEFAULT_PORT}`
      return
    }
  }

  try {
    if (await checkHealth(DEFAULT_PORT)) {
      backendBaseUrl = `http://127.0.0.1:${DEFAULT_PORT}`
      return
    }

    const port = await findAvailablePort(DEFAULT_PORT)
    backendBaseUrl = `http://127.0.0.1:${port}`

    const { cmd, argsPrefix } = resolvePythonCommand()
    const logs = []

    backendProc = spawn(
      cmd,
      [...argsPrefix, "main:app", "--host", "127.0.0.1", "--port", String(port)],
      {
        cwd: BACKEND_DIR,
        env: {
          ...process.env,
          PYTHONUNBUFFERED: "1",
          SIGNBRIDGE_FRONTEND_DIST: FRONTEND_DIST_DIR,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    )

    const captureLog = (chunk) => {
      const text = chunk.toString("utf-8")
      logs.push(text)
      if (logs.length > 80) logs.shift()
      process.stdout.write(`[backend] ${text}`)
    }

    backendProc.stdout?.on("data", captureLog)
    backendProc.stderr?.on("data", captureLog)

    let earlyExit = null
    backendProc.once("exit", (code, signal) => {
      earlyExit = `code=${code} signal=${signal}`
      backendProc = null
    })

    const deadline = Date.now() + 45000
    while (Date.now() < deadline) {
      if (earlyExit) {
        throw new Error(`Backend thoát sớm (${earlyExit}).\n\n${logs.slice(-15).join("")}`)
      }
      if (await checkHealth(port)) {
        return
      }
      await new Promise((r) => setTimeout(r, 400))
    }

    throw new Error(`Hết thời gian chờ FastAPI tại ${backendBaseUrl}.\n\n${logs.slice(-15).join("")}`)
  } finally {
    if (hasLock) {
      releaseBackendLock()
    }
  }
}

function stopBackend() {
  if (!backendProc) return
  const proc = backendProc
  backendProc = null
  try {
    proc.kill("SIGTERM")
    setTimeout(() => {
      try {
        if (!proc.killed) proc.kill("SIGKILL")
      } catch {
        // ignore
      }
    }, 2000)
  } catch {
    // ignore
  }
}

function getLayoutDisplays() {
  const primary = screen.getPrimaryDisplay()
  const all = screen.getAllDisplays()
  const secondary = all.find((d) => d.id !== primary.id) || null
  return { primary, secondary, count: all.length }
}

function createPatientWindow(kioskId = activePatientKioskId, options = {}) {
  const standalone = Boolean(options.standalone)
  const normKiosk = (kioskId || "MAY-1").trim().toUpperCase()
  activePatientKioskId = normKiosk
  const targetUrl = `${backendBaseUrl}/kiosk?kiosk=${encodeURIComponent(normKiosk)}`

  if (patientWindow && !patientWindow.isDestroyed()) {
    const currentUrl = patientWindow.webContents.getURL()
    if (!currentUrl.includes(`kiosk=${encodeURIComponent(normKiosk)}`)) {
      void patientWindow.loadURL(targetUrl)
    }
    if (patientWindow.isMinimized()) patientWindow.restore()
    patientWindow.show()
    patientWindow.focus()
    return patientWindow
  }

  const { primary, secondary } = getLayoutDisplays()
  const useSecondScreen = Boolean(secondary)
  const useFullscreen = useSecondScreen && process.env.SIGNBRIDGE_NO_FULLSCREEN !== "1"

  const bounds = useSecondScreen
    ? secondary.bounds
    : standalone
      ? {
          x: primary.workArea.x + Math.floor(primary.workArea.width * 0.5),
          y: primary.workArea.y,
          width: Math.floor(primary.workArea.width * 0.5),
          height: primary.workArea.height,
        }
      : {
          x: primary.workArea.x + Math.floor(primary.workArea.width * 0.48),
          y: primary.workArea.y,
          width: Math.floor(primary.workArea.width * 0.52),
          height: primary.workArea.height,
        }

  patientWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    title: standalone
      ? `SignBridge AI — App Người Khám (${normKiosk})`
      : `SignBridge AI — Màn Hình Bệnh Nhân (${normKiosk})`,
    autoHideMenuBar: true,
    fullscreen: useFullscreen,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  patientWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(backendBaseUrl)) {
      void patientWindow.loadURL(url)
    }
    return { action: "deny" }
  })

  patientWindow.on("closed", () => {
    patientWindow = null
    if (standalone && !isQuitting) {
      isQuitting = true
      app.quit()
    }
  })

  void patientWindow.loadURL(targetUrl)
  return patientWindow
}

function createStaffWindow() {
  const { primary, secondary } = getLayoutDisplays()
  const isSplitReception = DESKTOP_MODE === "reception"
  const bounds = secondary
    ? primary.workArea
    : isSplitReception
      ? {
          x: primary.workArea.x,
          y: primary.workArea.y,
          width: Math.floor(primary.workArea.width * 0.5),
          height: primary.workArea.height,
        }
      : {
          x: primary.workArea.x + Math.floor(primary.workArea.width * 0.08),
          y: primary.workArea.y + Math.floor(primary.workArea.height * 0.05),
          width: Math.min(1240, Math.floor(primary.workArea.width * 0.84)),
          height: Math.floor(primary.workArea.height * 0.9),
        }

  staffWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    title: isSplitReception
      ? "SignBridge AI — App Tiếp Nhận Y Tế"
      : "SignBridge AI — Bàn Tiếp Nhận Y Tế",
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  if (secondary) {
    staffWindow.maximize()
  }

  staffWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.includes("/kiosk")) {
      if (isSplitReception) {
        return { action: "deny" }
      }
      try {
        const parsed = new URL(url, backendBaseUrl)
        const kiosk = parsed.searchParams.get("kiosk") || activePatientKioskId
        createPatientWindow(kiosk)
      } catch {
        createPatientWindow(activePatientKioskId)
      }
      return { action: "deny" }
    }
    return { action: "allow" }
  })

  staffWindow.on("closed", () => {
    staffWindow = null
    if (!isQuitting) {
      isQuitting = true
      if (patientWindow && !patientWindow.isDestroyed()) {
        patientWindow.close()
      }
      app.quit()
    }
  })

  void staffWindow.loadURL(`${backendBaseUrl}/reception`)
  return staffWindow
}

function configurePermissions(targetSession = session.defaultSession) {
  const allowedPermissions = new Set([
    "media",
    "mediaKeySystem",
    "notifications",
    "clipboard-read",
    "clipboard-sanitized-write",
  ])

  targetSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.has(permission))
  })
  targetSession.setPermissionCheckHandler((_webContents, permission) => {
    return allowedPermissions.has(permission)
  })
}

function createDemoMultiWindows() {
  const { primary } = getLayoutDisplays()
  const { x, y, width, height } = primary.workArea
  const halfW = Math.floor(width / 2)
  const halfH = Math.floor(height / 2)

  const slots = [
    {
      title: "Quầy 1 — Nhân viên (/reception)",
      url: `${backendBaseUrl}/reception`,
      bounds: { x, y, width: halfW, height: halfH },
      partition: "persist:demo-staff-1",
      kioskId: null,
    },
    {
      title: "Máy 1 — Bệnh nhân",
      url: `${backendBaseUrl}/kiosk?kiosk=MAY-1`,
      bounds: { x: x + halfW, y, width: halfW, height: halfH },
      partition: "persist:demo-kiosk-1",
      kioskId: "MAY-1",
    },
    {
      title: "Quầy 2 — Nhân viên (/reception)",
      url: `${backendBaseUrl}/reception`,
      bounds: { x, y: y + halfH, width: halfW, height: halfH },
      partition: "persist:demo-staff-2",
      kioskId: null,
    },
    {
      title: "Máy 2 — Bệnh nhân",
      url: `${backendBaseUrl}/kiosk?kiosk=MAY-2`,
      bounds: { x: x + halfW, y: y + halfH, width: halfW, height: halfH },
      partition: "persist:demo-kiosk-2",
      kioskId: "MAY-2",
    },
  ]

  for (const slot of slots) {
    const ses = session.fromPartition(slot.partition)
    configurePermissions(ses)
    const win = new BrowserWindow({
      x: slot.bounds.x,
      y: slot.bounds.y,
      width: slot.bounds.width,
      height: slot.bounds.height,
      title: slot.title,
      autoHideMenuBar: true,
      webPreferences: {
        preload: PRELOAD_PATH,
        partition: slot.partition,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    if (slot.kioskId) {
      demoPatientWindows.set(slot.kioskId, win)
      win.on("closed", () => {
        demoPatientWindows.delete(slot.kioskId)
      })
    }
    void win.loadURL(slot.url)
  }
}

ipcMain.handle("signbridge:open-patient-screen", (_event, kioskId) => {
  const norm = (kioskId || "MAY-1").trim().toUpperCase()
  if (DESKTOP_MODE === "reception") {
    return { ok: true, kioskId: norm, external: true }
  }
  const demoWin = demoPatientWindows.get(norm)
  if (demoWin && !demoWin.isDestroyed()) {
    demoWin.show()
    demoWin.focus()
    return { ok: true, kioskId: norm }
  }
  if (DESKTOP_MODE === "demo4") {
    return { ok: true, kioskId: norm }
  }
  createPatientWindow(norm)
  return { ok: true, kioskId: activePatientKioskId }
})

ipcMain.handle("signbridge:close-patient-screen", () => {
  if (
    DESKTOP_MODE === "unified" &&
    patientWindow &&
    !patientWindow.isDestroyed()
  ) {
    patientWindow.close()
    patientWindow = null
  }
  return { ok: true }
})

ipcMain.handle("signbridge:get-displays", () => {
  const { secondary, count } = getLayoutDisplays()
  return {
    displayCount: count,
    hasSecondDisplay: Boolean(secondary),
    kioskId: activePatientKioskId,
  }
})

app.whenReady().then(async () => {
  configurePermissions()

  if (!fs.existsSync(path.join(FRONTEND_DIST_DIR, "index.html"))) {
    dialog.showErrorBox(
      "SignBridge AI — Chưa build Frontend",
      `Không tìm thấy ${path.join(FRONTEND_DIST_DIR, "index.html")}.\nVui lòng chạy "npm run build" trong thư mục frontend trước.`,
    )
    app.quit()
    return
  }

  try {
    await ensureBackendRunning()
  } catch (err) {
    dialog.showErrorBox(
      "Không khởi động được SignBridge Backend",
      err instanceof Error ? err.message : String(err),
    )
    stopBackend()
    app.quit()
    return
  }

  if (DESKTOP_MODE === "demo4") {
    createDemoMultiWindows()
    return
  }

  if (DESKTOP_MODE === "kiosk") {
    createPatientWindow(INITIAL_KIOSK_ID, { standalone: true })
    return
  }

  // Chế độ reception (chỉ app tiếp nhận) hoặc unified (tự mở cửa sổ bệnh nhân khi tạo/đẩy phiên)
  createStaffWindow()
})

app.on("before-quit", () => {
  isQuitting = true
  stopBackend()
})

app.on("window-all-closed", () => {
  stopBackend()
  if (process.platform !== "darwin") {
    app.quit()
  }
})

