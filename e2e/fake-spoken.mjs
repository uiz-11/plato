// The scripted listener for a voice (v3.1 D102): stands in for `spoken`.
// Started as `<folder> <chat id> <recording id>`, with spoken's input and
// output. What it does is read from `<folder>/<chat id>.ears.json`, and its
// process id is written to `<folder>/<chat id>.<recording id>.ears`.

import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const [folder, chat, recording] = process.argv.slice(2)

let what = { after: 0 }
try {
  what = JSON.parse(readFileSync(join(folder, `${chat}.ears.json`), "utf8"))
} catch (error) {
  if (error.code !== "ENOENT") throw error
}
writeFileSync(join(folder, `${chat}.${recording}.ears`), String(process.pid))

if (what.fail === "start") process.exit(1)
// A program that never answers must not outlive its test run for long.
if (what.hang) setTimeout(() => process.exit(1), 120_000)

// Whoever started it may be gone.
process.stdout.on("error", () => {})

let bytes = 0
process.stdin.on("data", (chunk) => {
  bytes += chunk.length
  if (what.hang) return
  const seconds = bytes / 32_000
  if (!what.never && seconds >= what.after)
    process.stdout.write("yes\n", () => process.exit(0))
  else if (seconds <= (what.stallsAfter ?? Infinity))
    process.stdout.write(`no ${seconds.toFixed(2)}\n`)
})
