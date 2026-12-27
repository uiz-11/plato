// One chat's voice input (v3.1 plan: The page; decisions D40 to D47): the
// microphone's sound goes to Plato while the learner talks, and the text it
// answers goes into the box. It knows nothing of React.

import { makeId } from "@/lib/chat/draft"
import { voiceMarkKey } from "@/lib/chat/gone"

import { RATE, type Microphone } from "./microphone"

export type VoiceReason =
  "blocked" | "noMicrophone" | "nothing" | "unavailable" | "interrupted"

export interface VoiceView {
  /** `asking`: for the model and the microphone. Nothing shows of it. */
  phase: "off" | "asking" | "listening" | "making"
  /** Of sound so far. */
  seconds: number
  /** The line above the box. */
  reason: VoiceReason | null
  /** Listening, and nobody has been heard in 5 s of sound or more. */
  silent: boolean
}

/** What it needs of the page. */
export interface VoiceDeps {
  openMicrophone: () => Promise<Microphone>
  /** Whether an answer says that the chat is gone (it handles a 401 too). */
  gone: (res: Response) => Promise<boolean>
  /** Puts the text into the box, once no word of an input method is unfinished. */
  whenTyped: () => Promise<void>
  insert: (text: string) => void
  onDeleted: () => void
  /** Plato could not be reached. */
  onLost: () => void
  /** Tells the phone app to keep the screen on (D60). */
  keepScreenOn: (on: boolean) => void
  /** The phone app is one that iOS would close for asking (D41). */
  oldApp: () => boolean
}

const PART = RATE
/** Of one request: 256 KiB (D20), in samples. */
const MAX_PART = (256 * 1024) / 2
export const MAX_SECONDS = 120
const ANSWER_MS = 5_000
const FIRST_SOUND_MS = 5_000
/** Of sound with nobody heard, before the learner is told. */
const SILENT = 5 * RATE
export const TEXT_MS = 30_000

interface Run {
  id: string
  microphone: Microphone | null
  /** Not sent yet. */
  sound: Int16Array[]
  waiting: number
  heard: number
  /** Samples that have been sent. */
  sent: number
  /** The number of the next part. */
  part: number
  sending: boolean
  stopped: boolean
  abort: AbortController
  timer?: ReturnType<typeof setTimeout>
}

const OFF: VoiceView = {
  phase: "off",
  seconds: 0,
  reason: null,
  silent: false,
}

export class Voice {
  private view = OFF
  private run: Run | null = null
  private listeners = new Set<() => void>()

  private deps!: VoiceDeps

  constructor(private chatId: string) {}

  /** Before the learner can press anything, and when the page's own change. */
  connect(deps: VoiceDeps) {
    this.deps = deps
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  get = () => this.view

  /** A press of the microphone. */
  press = () => {
    if (this.view.phase === "off") void this.begin()
    else if (this.run && this.view.phase === "listening") this.stop(this.run)
  }

  /** The box changed, or was sent: the line above it goes. */
  changed = () => {
    if (this.view.reason) this.show({ reason: null })
  }

  /** The learner leaves the chat, or Plato can't be reached: it is all lost. */
  leave = () => {
    if (this.run) this.end(this.run, null, true)
  }

  /** The chat is shown, or Plato is back: says what was lost, once. */
  back = () => {
    if (this.run || !this.marked()) return
    this.mark(false)
    this.show({ reason: "interrupted" })
  }

  private show(change: Partial<VoiceView>) {
    this.view = { ...this.view, ...change }
    for (const l of this.listeners) l()
  }

  private address(query = "") {
    return `/api/chat/${encodeURIComponent(this.chatId)}/voice${query}`
  }

  private async begin() {
    const run: Run = {
      id: makeId(),
      microphone: null,
      sound: [],
      waiting: 0,
      heard: 0,
      sent: 0,
      part: 0,
      sending: false,
      stopped: false,
      abort: new AbortController(),
    }
    this.run = run
    this.show({ phase: "asking", seconds: 0, reason: null })
    this.deps.keepScreenOn(true)
    if (this.deps.oldApp()) return this.end(run, "unavailable")

    const body = await this.ask<{ ready?: boolean }>(
      run,
      this.address(),
      {},
      ANSWER_MS
    )
    if (!body) return
    if (!body.ready) return this.end(run, "unavailable")

    let microphone: Microphone
    try {
      microphone = await this.deps.openMicrophone()
    } catch (error) {
      const name = (error as Error | null)?.name
      return this.end(
        run,
        name === "NotAllowedError"
          ? "blocked"
          : name === "NotFoundError"
            ? "noMicrophone"
            : "unavailable"
      )
    }
    // Allowed after the learner had left.
    if (this.run !== run) return microphone.close()
    run.microphone = microphone
    run.timer = setTimeout(() => this.end(run, "unavailable"), FIRST_SOUND_MS)
    microphone.start(
      (sound) => this.hear(run, sound),
      () => {
        if (this.view.phase === "listening") this.stop(run)
      }
    )
  }

  private hear(run: Run, sound: Int16Array) {
    if (this.run !== run || run.stopped) return
    if (!run.heard) {
      clearTimeout(run.timer)
      this.mark(true)
      this.show({ phase: "listening" })
    }
    run.sound.push(sound)
    run.waiting += sound.length
    run.heard += sound.length
    const seconds = Math.floor(run.heard / RATE)
    if (seconds !== this.view.seconds) this.show({ seconds })
    if (seconds >= MAX_SECONDS) this.stop(run)
    else if (run.waiting >= PART) void this.send(run)
  }

  private stop(run: Run) {
    if (this.run !== run || run.stopped) return
    run.stopped = true
    run.microphone?.close()
    this.show({ phase: "making", silent: false })
    // One clock for the last part, the text and an unfinished word.
    run.timer = setTimeout(() => this.end(run, "unavailable"), TEXT_MS)
    void this.send(run)
  }

  /** Sends what waits, one part after the answer to the one before. */
  private async send(run: Run) {
    if (run.sending) return
    run.sending = true
    while (this.run === run && (run.stopped || run.waiting >= PART)) {
      const last = run.stopped && run.waiting <= MAX_PART
      const sound = this.take(run)
      run.sent += sound.length
      const body = await this.ask<{
        state?: string
        text?: string
        anybody?: boolean
      }>(
        run,
        this.address(
          `?recording=${run.id}&part=${run.part++}${last ? "&last=1" : ""}`
        ),
        {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: sound,
        },
        last ? null : ANSWER_MS
      )
      if (!body) return
      if (body.state === "nothing") return this.end(run, "nothing")
      if (body.state === "text" && body.text) {
        await this.deps.whenTyped()
        if (this.run !== run) return
        this.deps.insert(body.text)
        return this.end(run, null)
      }
      if (body.state !== "listening" || last)
        return this.end(run, "unavailable")
      const silent =
        !run.stopped && body.anybody === false && run.sent >= SILENT
      if (silent !== this.view.silent) this.show({ silent })
    }
    run.sending = false
  }

  /** At most one request's worth of what waits. */
  private take(run: Run): Int16Array<ArrayBuffer> {
    const all = new Int16Array(run.waiting)
    let at = 0
    for (const s of run.sound) {
      all.set(s, at)
      at += s.length
    }
    const part = all.slice(0, MAX_PART)
    const rest = all.slice(MAX_PART)
    run.sound = rest.length ? [rest] : []
    run.waiting = rest.length
    return part
  }

  /** The body of a good answer. Anything else ends the recording (D44). */
  private async ask<T>(
    run: Run,
    address: string,
    init: RequestInit,
    ms: number | null
  ): Promise<T | null> {
    const late = ms === null ? null : setTimeout(() => run.abort.abort(), ms)
    try {
      const res = await fetch(address, { ...init, signal: run.abort.signal })
      if (this.run !== run) return null
      if (res.status >= 500) throw new Error(`status ${res.status}`)
      if (res.ok) {
        const body = (await res.json()) as T
        return this.run === run ? body : null
      }
      const deleted = await this.deps.gone(res)
      if (this.run !== run) return null
      if (deleted) {
        this.end(run, null)
        this.deps.onDeleted()
      } else if (res.status === 401) this.leave()
      else this.end(run, res.status === 404 ? "interrupted" : "unavailable")
    } catch {
      if (this.run !== run) return null
      this.leave()
      this.deps.onLost()
    } finally {
      if (late) clearTimeout(late)
    }
    return null
  }

  /** `lost`: the learner is told of it when they, or Plato, are back. */
  private end(run: Run, reason: VoiceReason | null, lost = false) {
    if (this.run !== run) return
    this.run = null
    clearTimeout(run.timer)
    run.microphone?.close()
    run.abort.abort()
    if (!lost) this.mark(false)
    // Also after an end that Plato knows of: it is harmless (D23).
    if (run.part)
      void fetch(this.address(`?recording=${run.id}`), {
        method: "DELETE",
        keepalive: true,
      }).catch(() => {})
    this.deps.keepScreenOn(false)
    this.show({ ...OFF, reason })
  }

  /** The tab's mark that a recording is under way: no words (plan: Interrupted). */
  private mark(on: boolean) {
    const key = voiceMarkKey(this.chatId)
    try {
      if (on) sessionStorage.setItem(key, "1")
      else sessionStorage.removeItem(key)
    } catch {
      // Without storage nothing is said of a recording that was lost.
    }
  }
  private marked(): boolean {
    try {
      return sessionStorage.getItem(voiceMarkKey(this.chatId)) !== null
    } catch {
      return false
    }
  }
}
