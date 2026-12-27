// The scripted speech program (v3.1 D24, D25): stands in for `hear` where there
// is no model. Started as `<folder> <chat id> <recording id>`, with hear's input
// and output (D2, D3). What it does is read from `<folder>/<chat id>.json`, and
// what it got is written to `<folder>/<chat id>.<recording id>.got`.

import { createHash } from "node:crypto"
import { readFileSync, renameSync, writeFileSync, writeSync } from "node:fs"
import { join } from "node:path"

const [folder, chat, recording] = process.argv.slice(2)

let what = { text: "heard" }
try {
  what = JSON.parse(readFileSync(join(folder, `${chat}.json`), "utf8"))
} catch (error) {
  if (error.code !== "ENOENT") throw error
}

const got = {
  recording,
  startedAt: performance.timeOrigin,
  words: "",
  bytes: 0,
  sha256: null,
  pid: process.pid,
  closed: false,
}
// Renamed into place, so a test never reads half of it.
function note() {
  const file = join(folder, `${chat}.${recording}.got`)
  writeFileSync(`${file}.tmp`, JSON.stringify(got))
  renameSync(`${file}.tmp`, file)
}
note()

if (what.fail === "start") process.exit(1)
// A program that never answers must not outlive its test run for long.
if (what.hang) setTimeout(() => process.exit(1), 120_000)

const hash = createHash("sha256")
let line = Buffer.alloc(0)
let lineRead = false

process.stdin.on("data", (chunk) => {
  let sound = chunk
  if (!lineRead) {
    line = Buffer.concat([line, chunk])
    const end = line.indexOf("\n")
    if (end < 0) return
    lineRead = true
    got.words = line.subarray(0, end).toString("utf8")
    sound = line.subarray(end + 1)
  }
  got.bytes += sound.length
  hash.update(sound)
  note()
})

process.stdin.on("end", () => {
  got.closed = true
  got.sha256 = hash.digest("hex")
  note()
  // As hear: input without the first line's end is a failure.
  if (!lineRead || what.fail === "hearing") {
    // As a program's error output might: what it was given.
    writeSync(2, `failed with the words: ${got.words}\n`)
    process.exit(1)
  }
  if (what.hang) return
  setTimeout(() => {
    // Whoever started it may be gone.
    process.stdout.on("error", () => {})
    process.stdout.write(`${JSON.stringify({ text: what.text })}\n`)
  }, what.afterMs ?? 0)
})
