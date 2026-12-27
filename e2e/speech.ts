// The scripted speech program for tests (v3.1 D24, D25). Start the server with
// `speechEnv()`, say what a chat's recordings do with `speechDoes`, and read
// what the program got with `speechGot`.

import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

export type SpeechDoes =
  | { text: string; afterMs?: number }
  | { fail: "start" | "hearing" }
  | { hang: true }

export interface SpeechGot {
  recording: string
  /** The line of words it was given. */
  words: string
  /** Of sound, without the words; grows while it arrives. */
  bytes: number
  /** Of the sound; set once the input has closed. */
  sha256: string | null
  pid: number
  closed: boolean
}

// Beside the run's database, so the global teardown removes it.
const folder = () =>
  process.env.PLATO_E2E_DB_PATH
    ? join(dirname(process.env.PLATO_E2E_DB_PATH), "speech")
    : join(tmpdir(), `plato-speech-${process.pid}`)

/** What a server needs to use the scripted program. */
export function speechEnv(): { PLATO_SPEECH: string } {
  const dir = folder()
  mkdirSync(dir, { recursive: true })
  // Plato gives the program no PATH that would find Node.
  const program = join(dir, "hear")
  const script = join(import.meta.dirname, "fake-hear.mjs")
  writeFileSync(
    program,
    `#!/bin/sh\nexec '${process.execPath}' '${script}' '${dir}' "$@"\n`
  )
  chmodSync(program, 0o755)
  return { PLATO_SPEECH: program }
}

export function speechDoes(chatId: string, what: SpeechDoes): void {
  mkdirSync(folder(), { recursive: true })
  writeFileSync(join(folder(), `${chatId}.json`), JSON.stringify(what))
}

/** The chat's recordings, in the order their programs started. */
export function speechGot(chatId: string): SpeechGot[] {
  return readdirSync(folder())
    .filter((f) => f.startsWith(`${chatId}.`) && f.endsWith(".got"))
    .map((f) => JSON.parse(readFileSync(join(folder(), f), "utf8")))
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((got) => {
      delete got.startedAt
      return got
    })
}
