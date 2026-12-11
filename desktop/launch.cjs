const { spawn } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")

const electronPath = require("electron")
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const extraArgs = process.argv.slice(2)
if (
  process.platform === "linux" &&
  process.env.SIGNBRIDGE_FORCE_SANDBOX !== "1" &&
  !extraArgs.includes("--no-sandbox")
) {
  const sandboxPath = path.join(path.dirname(electronPath), "chrome-sandbox")
  let hasRootSuid = false
  try {
    const st = fs.statSync(sandboxPath)
    hasRootSuid = st.uid === 0 && (st.mode & 0o4000) !== 0
  } catch {
    hasRootSuid = false
  }
  if (!hasRootSuid) {
    extraArgs.push("--no-sandbox")
  }
}

const child = spawn(electronPath, [path.join(__dirname, "main.cjs"), ...extraArgs], {
  env,
  stdio: "inherit",
})

const forwardSignal = (sig) => {
  if (!child.killed) {
    try {
      child.kill(sig)
    } catch {
      // ignore
    }
  }
}

process.on("SIGINT", () => forwardSignal("SIGINT"))
process.on("SIGTERM", () => forwardSignal("SIGTERM"))

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
  } else {
    process.exit(code ?? 0)
  }
})
