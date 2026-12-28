/*
 * The phone app's keyboard in the chat (v3.1 D120). The app keeps the page its
 * full height and says where the keyboard goes; the page moves the chat and the
 * message box there in step with it, then takes its new height. The top bar
 * never moves. A browser, and an app that does not know this, call nothing.
 */

declare global {
  interface Window {
    /**
     * The keyboard begins to cover `covered` CSS pixels of the page. `below` is
     * what it also crosses under the page, `duration` its own animation's time,
     * and `at` when it began to move, in milliseconds since the epoch.
     */
    platoKeyboard?: (
      covered: number,
      below: number,
      duration: number,
      at: number
    ) => void
  }
}

/** The keyboard's curve, one sample each 1/60 s. */
const CURVE = [
  0, 0.076, 0.236, 0.362, 0.508, 0.627, 0.724, 0.803, 0.868, 0.915, 0.95, 0.975,
  0.988, 0.995, 1,
]
const SPAN = 233
/** How far ahead of the keyboard's own time the move runs, each way. */
const LEAD = -6
/** A box that grew on focus has the page at its end one frame later. */
const PRESSED_FOR = 1500

export function ease(p: number): number {
  const x = Math.min(1, Math.max(0, p)) * (CURVE.length - 1)
  const i = Math.min(CURVE.length - 2, Math.floor(x))
  return CURVE[i] + (CURVE[i + 1] - CURVE[i]) * (x - i)
}

const atItsEnd = (el: Element) =>
  el.scrollHeight - el.clientHeight - el.scrollTop < 2

/** Waits this long for the app's call after the box got or lost the focus. */
const CALL_WITHIN = 500

let held = false
let judge: (() => void) | null = null

/**
 * Runs `what` now, or, while the box and the keyboard are on their way, once
 * they are there: half way, the chat only seems to have left its end. The last
 * one given wins.
 */
export function whenStill(what: () => void) {
  if (held) judge = what
  else what()
}

/** Tells the app whether this page moves with the keyboard itself. */
function declare(keyboard: boolean) {
  window.webkit?.messageHandlers?.plato?.postMessage({ keyboard })
}

/** Moves the chat with the app's keyboard until the returned call. */
export function followKeyboard(): () => void {
  if (!window.platoApp) return () => {}
  let height = 0
  let moving: Animation[] = []
  let styled: (() => void) | null = null
  let shell: HTMLElement | null = null
  // What was at the end is read when the finger comes down: the box grows on
  // focus, and the chat follows to its end only one frame later.
  let pressed: number | null = null
  const stop = new AbortController()
  let waiting: ReturnType<typeof setTimeout> | undefined
  const still = () => {
    clearTimeout(waiting)
    held = false
    const run = judge
    judge = null
    run?.()
  }

  const chat = () => {
    const bar = document.querySelector<HTMLElement>("[data-slot=chat-bar]")
    const list = document.querySelector<HTMLElement>("[data-slot=chat-entries]")
    const inner = list?.firstElementChild as HTMLElement | null | undefined
    return bar && list && inner ? { bar, list, inner } : null
  }
  const clear = () => {
    moving.forEach((a) => a.cancel())
    moving = []
    styled?.()
    styled = null
  }

  document.addEventListener(
    "pointerdown",
    () => {
      const list = chat()?.list
      pressed = list && atItsEnd(list) ? Date.now() : null
    },
    { capture: true, signal: stop.signal }
  )

  // The box grows and shrinks with the focus, before the app calls.
  for (const type of ["focusin", "focusout"] as const)
    document.addEventListener(
      type,
      (event) => {
        if (event.target !== chat()?.bar.querySelector("textarea")) return
        held = true
        clearTimeout(waiting)
        waiting = setTimeout(still, CALL_WITHIN)
      },
      { capture: true, signal: stop.signal }
    )

  window.platoKeyboard = (covered, below, duration, at) => {
    const page = chat()
    if (!page || covered === height) return
    const { bar, list, inner } = page
    shell = bar.parentElement!
    const up = covered > height
    const atEnd =
      atItsEnd(list) ||
      (up && pressed !== null && Date.now() - pressed < PRESSED_FOR)
    const tops = () => [
      bar.getBoundingClientRect().bottom,
      inner.getBoundingClientRect().top,
    ]
    const seen = tops()
    const layout = (h: number, follow = atEnd) => {
      shell!.style.height = h ? `calc(100svh - ${h}px)` : ""
      // The chat page places itself while it holds a blank space under the
      // chat (v3.2): the list's end is in that space.
      if (follow && !list.querySelector("[data-slot=chat-space]"))
        list.scrollTop = list.scrollHeight
      list.dispatchEvent(
        new CustomEvent("plato:laid-out", { detail: { follow } })
      )
    }
    clear()
    clearTimeout(waiting)
    held = true
    const top0 = list.scrollTop
    layout(height)
    const old = tops()
    layout(covered)
    const next = tops()
    const from = [seen[0] - old[0], seen[1] - old[1]]
    const to = [next[0] - old[0], next[1] - old[1]]
    // The chat is never moved down on the way up: the list would scroll
    // further, and the page would follow by as much.
    if (up) from[1] = Math.min(0, from[1])
    // The new height comes after the move on the way up, and before it on the
    // way down.
    if (up) {
      layout(height)
      if (!atEnd) list.scrollTop = top0
    }
    const opening = up && height === 0
    const closing = !up && covered === 0
    const full = (opening ? covered : height) + below
    height = covered

    // How far along the box is. The keyboard's first and last points are under
    // the page, where the box does not move.
    const along = (p: number) => {
      if (!opening && !closing) return ease(p)
      const risen = full * (opening ? ease(p) : 1 - ease(p)) - below
      const part = Math.max(0, risen) / (full - below)
      return opening ? part : 1 - part
    }
    const frames = (k: number) =>
      Array.from({ length: 25 }, (_, i) => {
        const v = from[k] + (to[k] - from[k]) * along(i / 24)
        return { transform: `translateY(${up ? v : v - to[k]}px)` }
      })

    // Over the chat, and its ground under it, while the two move apart.
    const field = bar.querySelector("textarea")
    bar.style.position = "relative"
    bar.style.zIndex = "1"
    bar.style.background = "var(--background)"
    bar.style.boxShadow = "0 600px 0 600px var(--background)"
    // The phone draws the cursor where the box was, not where it is seen.
    if (field) field.style.caretColor = "transparent"
    styled = () => {
      bar.style.position = ""
      bar.style.zIndex = ""
      bar.style.background = ""
      bar.style.boxShadow = ""
      if (field) field.style.caretColor = ""
    }

    const elapsed = Date.now() - at + LEAD
    moving = [bar, inner].map((el, k) => {
      const a = el.animate(frames(k), {
        duration: Math.min(SPAN, duration || SPAN),
        fill: "both",
      })
      a.startTime = performance.now() - elapsed
      return a
    })
    const mine = moving
    mine[0].finished.then(
      () => {
        if (moving !== mine) return
        // One who has scrolled away meanwhile is left there.
        if (up) layout(covered, atEnd && atItsEnd(list))
        clear()
        still()
      },
      () => {}
    )
  }

  declare(true)
  // A page brought back by Back is not mounted again.
  window.addEventListener("pageshow", () => declare(true), {
    signal: stop.signal,
  })

  return () => {
    stop.abort()
    clear()
    judge = null
    still()
    if (shell) shell.style.height = ""
    delete window.platoKeyboard
    declare(false)
  }
}
