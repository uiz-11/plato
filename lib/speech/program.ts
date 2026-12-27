import "server-only"

// Finds the speech program and starts it (v3.1 D1, D4, D5, D22, D24).

import { execFileSync, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync } from "node:fs"
import { join } from "node:path"

import { dbPath } from "@/lib/db/client"
import { platoFolderOf } from "@/lib/chat/staged-folder"

/** The real program and its model, as `scripts/speech/pins` name them now. */
function built(): { hear: string; model: string; profile: string } | null {
  try {
    const source = join(process.cwd(), "scripts", "speech")
    const pins = readFileSync(join(source, "pins"), "utf8")
    const pin = (name: string) =>
      new RegExp(`^${name}=(\\S+)$`, "m").exec(pins)![1]
    const program = createHash("sha256")
      .update(readFileSync(join(source, "hear.swift")))
      .update(pin("FRAMEWORK_SHA256"))
      .digest("hex")
    const speech = join(platoFolderOf(dbPath()), "speech")
    const hear = join(speech, `hear-${program.slice(0, 16)}`, "hear")
    const model = join(speech, `model-${pin("MODEL_SHA256").slice(0, 16)}.bin`)
    if (!existsSync(hear) || !existsSync(model)) return null
    const profile = readFileSync(join(source, "profile.sb"), "utf8").trim()
    return { hear, model, profile }
  } catch {
    // No scripts, no pins: there is no voice input here.
    return null
  }
}

export function speechReady(): boolean {
  const test = process.env.PLATO_SPEECH
  return test ? existsSync(test) : built() !== null
}

/** Listens for a voice (D100), when it was built from `spoken.swift` as it is. */
function builtSpotter(): { spoken: string; profile: string } | null {
  try {
    const source = join(process.cwd(), "scripts", "speech")
    const hash = createHash("sha256")
      .update(readFileSync(join(source, "spoken.swift")))
      .digest("hex")
    const spoken = join(
      platoFolderOf(dbPath()),
      "speech",
      `spoken-${hash.slice(0, 16)}`,
      "spoken"
    )
    if (!existsSync(spoken)) return null
    const profile = readFileSync(join(source, "profile.sb"), "utf8").trim()
    return { spoken, profile }
  } catch {
    return null
  }
}

/** The folder of prepared graphics code, the one place the program writes. */
const metal = () =>
  join(
    realpathSync(
      execFileSync("/usr/bin/getconf", ["DARWIN_USER_CACHE_DIR"], {
        encoding: "utf8",
      }).trim()
    ),
    "com.apple.metal"
  )

/** Never without the sandbox: no network, and no write but the graphics code. */
const sandboxed = (profile: string, command: string[]) => [
  "-D",
  `METAL=${metal()}`,
  "-p",
  profile,
  ...command,
]

function run(command: string, args: string[]) {
  // Its error output can quote the words, so it goes nowhere.
  const child = spawn(command, args, {
    stdio: ["pipe", "pipe", "ignore"],
    env: { HOME: "/var/empty", PATH: "/usr/bin:/bin" } as never,
  })
  // A system out of processes or files gives a child without pipes.
  child.on("error", () => {})
  return child.stdin && child.stdout ? child : null
}

/** The program's process for one recording; null when there is none to start. */
export function startSpeech(chatId: string, recording: string) {
  const test = process.env.PLATO_SPEECH
  if (test) return existsSync(test) ? run(test, [chatId, recording]) : null
  const found = built()
  if (!found) return null
  return run(
    "/usr/bin/sandbox-exec",
    sandboxed(found.profile, [found.hear, found.model])
  )
}

/** The process that says whether anybody speaks; null when there is none. */
export function startSpotter(chatId: string, recording: string) {
  try {
    // With a scripted speech program, only a scripted one listens.
    if (process.env.PLATO_SPEECH) {
      const test = process.env.PLATO_SPOKEN
      return test && existsSync(test) ? run(test, [chatId, recording]) : null
    }
    const found = builtSpotter()
    if (!found) return null
    return run(
      "/usr/bin/sandbox-exec",
      sandboxed(found.profile, [found.spoken])
    )
  } catch {
    // Only a help: without it the recording is as before.
    return null
  }
}
