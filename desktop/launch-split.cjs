const { spawn } = require("node:child_process")
const path = require("node:path")

const launchScript = path.join(__dirname, "launch.cjs")
const extraArgs = process.argv.slice(2)

const children = [
  spawn(process.execPath, [launchScript, "--mode=reception", ...extraArgs], {
    stdio: "inherit",
    env: process.env,
  }),
  spawn(process.execPath, [launchScript, "--mode=kiosk", ...extraArgs], {
    stdio: "inherit",
    env: process.env,
  }),
]

const forwardSignal = (sig) => {
  for (const child of children) {
    if (!child.killed) {
      try {
        child.kill(sig)
      } catch {
        // ignore
      }
    }
  }
}

process.on("SIGINT", () => forwardSignal("SIGINT"))
process.on("SIGTERM", () => forwardSignal("SIGTERM"))

let remaining = children.length
let exitCode = 0

for (const child of children) {
  child.on("exit", (code) => {
    if (typeof code === "number" && code !== 0 && exitCode === 0) {
      exitCode = code
    }
    remaining -= 1
    if (remaining === 0) {
      process.exit(exitCode)
    }
  })
}

