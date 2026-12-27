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
export function speechEnv(): { PLATO_SPEECH: string; PLATO_SPOKEN: string } {
  const dir = folder()
  mkdirSync(dir, { recursive: true })
  // Plato gives the program no PATH that would find Node.
  const stand = (name: string, fake: string) => {
    const program = join(dir, name)
    const script = join(import.meta.dirname, fake)
    writeFileSync(
      program,
      `#!/bin/sh\nexec '${process.execPath}' '${script}' '${dir}' "$@"\n`
    )
    chmodSync(program, 0o755)
    return program
  }
  return {
    PLATO_SPEECH: stand("hear", "fake-hear.mjs"),
    PLATO_SPOKEN: stand("spoken", "fake-spoken.mjs"),
  }
}

/** What the scripted listener does; without this it hears a voice at once. */
export type SpokenDoes =
  | { after: number }
  /** Hears nobody; with `stallsAfter`, says nothing past that many seconds. */
  | { never: true; stallsAfter?: number }
  | { fail: "start" }
  | { hang: true }

export function spokenDoes(chatId: string, what: SpokenDoes): void {
  mkdirSync(folder(), { recursive: true })
  writeFileSync(join(folder(), `${chatId}.ears.json`), JSON.stringify(what))
}

/** The processes of the chat's listeners, in the order they started. */
export function spokenPids(chatId: string): number[] {
  return readdirSync(folder())
    .filter((f) => f.startsWith(`${chatId}.`) && f.endsWith(".ears"))
    .map((f) => Number(readFileSync(join(folder(), f), "utf8")))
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
