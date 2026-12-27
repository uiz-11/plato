import "server-only"

// One speech program for each recording: its parts, its limits and its end
// (v3.1 D20, D21, D23). The sound goes straight into the program; Plato keeps
// no copy, and logs nothing of it or of the words.

import type { ChildProcess } from "node:child_process"

import { startSpeech, startSpotter } from "./program"

/** 2 minutes and 5 s of 16 kHz, one channel, 16 bits. */
export const MAX_SOUND = 125 * 32_000
export const MAX_PART = 256 * 1024
/** Without a part before the last one. */
export const IDLE_MS = 10_000
/** From the last part to the text. */
export const TEXT_MS = 35_000
/** How long an ended recording's id is refused. */
const GONE_MS = 5 * 60_000

/** How far behind the sound the listener for a voice may be, in bytes. */
const BEHIND = 2 * 32_000

export type Heard =
  /** `anybody`: whether a voice was heard so far; absent when unknown (D101). */
  | { state: "listening"; anybody?: boolean }
  | { state: "nothing" | "failed" }
  | { state: "text"; text: string }
/** `null`: no such recording, or one that has ended or was given up. */
export type Answer = Heard | null

interface Recording {
  chat: string
  child: ChildProcess
  /** Listens for a voice, until it has heard one or the recording is over. */
  spotter: ChildProcess | null
  anybody: boolean
  /** Of sound, in bytes: how far it listened and heard nobody. */
  checked: number
  /** The number of the next part. */
  next: number
  sound: number
  last: boolean
  /** Plato ended it: nothing more of it is answered. */
  ended: boolean
  failed: boolean
  timer?: ReturnType<typeof setTimeout>
  /** The program's output and exit status, once it is over. */
  over: Promise<{ code: number | null; out: string }>
}

// On globalThis: the routes are bundled apart and must share them.
const g = globalThis as {
  __platoRecordings?: {
    open: Map<string, Recording>
    gone: Map<string, ReturnType<typeof setTimeout>>
  }
}
const recordings = () =>
  (g.__platoRecordings ??= { open: new Map(), gone: new Map() })

/** Forgets it, and refuses its id for a while. */
function forget(id: string): void {
  const { open, gone } = recordings()
  clearTimeout(open.get(id)?.timer)
  open.get(id)?.spotter?.kill("SIGKILL")
  open.delete(id)
  clearTimeout(gone.get(id))
  gone.set(id, setTimeout(() => gone.delete(id), GONE_MS).unref())
}

function end(id: string): void {
  const recording = recordings().open.get(id)
  if (recording) {
    recording.ended = true
    recording.child.kill("SIGKILL")
  }
  forget(id)
}

/** The page gives up (D23); also for an id that was never there. */
export function giveUp(chat: string, id: string): void {
  const open = recordings().open.get(id)
  if (!open || open.chat === chat) end(id)
}

/** A deleted subject's recordings end with its chats. */
export function endRecordingsOf(chats: ReadonlySet<string>): void {
  for (const [id, recording] of recordings().open)
    if (chats.has(recording.chat)) end(id)
}

const failed = (code: number | null): Heard => {
  console.error(
    `Voice input: the speech program failed (exit status ${code ?? "none"}).`
  )
  return { state: "failed" }
}

function listenForVoice(recording: Recording, id: string): void {
  const spotter = startSpotter(recording.chat, id)
  if (!spotter) return
  recording.spotter = spotter
  let out = ""
  spotter.stdin!.on("error", () => {})
  spotter.stdout!.setEncoding("utf8").on("data", (d: string) => {
    const lines = (out + d).split("\n")
    out = lines.pop()!
    for (const line of lines)
      if (line === "yes") recording.anybody = true
      else if (line.startsWith("no "))
        recording.checked = Number(line.slice(3)) * 32_000
  })
  // Ended without having heard one: nothing is known any more.
  const over = () => {
    recording.spotter = null
    recording.checked = 0
  }
  spotter.on("error", over)
  spotter.on("close", over)
}

/** Nobody is heard only while the listener keeps up with the sound. */
function anybody({ anybody, checked, sound }: Recording, part: number) {
  if (anybody) return { anybody }
  return checked > 0 && sound - part - checked <= BEHIND
    ? { anybody }
    : undefined
}

function start(chat: string, id: string, words: string[]): Recording | null {
  const child = startSpeech(chat, id)
  if (!child) return null
  let out = ""
  child.stdout!.setEncoding("utf8").on("data", (d: string) => (out += d))
  // A program that has ended takes no more input; its exit tells that.
  child.stdin!.on("error", () => {})
  const over = new Promise<{ code: number | null; out: string }>((done) => {
    child.on("error", () => done({ code: null, out: "" }))
    child.on("close", (code) => done({ code, out }))
  })
  const recording: Recording = {
    chat,
    child,
    spotter: null,
    anybody: false,
    checked: 0,
    next: 0,
    sound: 0,
    last: false,
    ended: false,
    failed: false,
    over,
  }
  void over.then(() => {
    // Over before its input was: the next part is told.
    if (recording.last || recording.ended) return
    recording.failed = true
  })
  child.stdin!.write(`${words.join(", ")}\n`)
  recordings().open.set(id, recording)
  listenForVoice(recording, id)
  return recording
}

/** The text the program wrote, or that it failed. */
function textOf(code: number | null, out: string): Heard {
  if (code !== 0) return failed(code)
  try {
    const { text } = JSON.parse(out) as { text: unknown }
    if (typeof text === "string")
      return text ? { state: "text", text } : { state: "nothing" }
  } catch {
    // Not its answer: it failed.
  }
  return failed(code)
}

/**
 * One part of a recording. The first starts its program, with `words`. The
 * answer to the last one comes when the text is made.
 */
export async function hearPart(part: {
  chat: string
  id: string
  number: number
  last: boolean
  sound: Buffer
  words: () => string[]
}): Promise<Answer> {
  const { open, gone } = recordings()
  const { chat, id, number, last, sound } = part
  if (gone.has(id)) return null
  let recording = open.get(id)
  if (recording && recording.chat !== chat) return null
  if (!recording) {
    if (number !== 0) return null
    const started = start(chat, id, part.words())
    if (!started) {
      forget(id)
      return { state: "failed" }
    }
    recording = started
  }
  // Out of order, or after the last: it ends.
  if (number !== recording.next || recording.last) {
    end(id)
    return null
  }
  if (recording.failed) {
    const { code } = await recording.over
    forget(id)
    return failed(code)
  }
  recording.next++
  recording.sound += sound.length
  if (recording.sound > MAX_SOUND) {
    end(id)
    return null
  }
  clearTimeout(recording.timer)
  recording.child.stdin!.write(sound)
  if (!recording.anybody) recording.spotter?.stdin!.write(sound)
  if (!last) {
    recording.timer = setTimeout(() => end(id), IDLE_MS)
    return { state: "listening", ...anybody(recording, sound.length) }
  }
  recording.last = true
  recording.spotter?.kill("SIGKILL")
  recording.child.stdin!.end()
  // A program that hangs is ended, and counts as failed.
  recording.timer = setTimeout(() => recording.child.kill("SIGKILL"), TEXT_MS)
  const { code, out } = await recording.over
  if (recording.ended) return null
  forget(id)
  return textOf(code, out)
}
