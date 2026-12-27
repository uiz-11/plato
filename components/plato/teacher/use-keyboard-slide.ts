// The box goes down with the phone's keyboard (v3.1 D70). The phone app gives
// the page its full height as soon as the keyboard starts down, and says how
// long that takes; the bar under the chat moves there in that time.

import { useEffect, type RefObject } from "react"

/** The curve of the keyboard of iOS as recorded, a sixtieth of a second a step,
 * in shares of the time iOS says it takes: it arrives far sooner. */
const EASING =
  "linear(0, 0.22 4.35%, 0.36 8.7%, 0.51 13.05%, 0.62 17.4%, 0.72 21.75%, 0.8 26.1%, 0.87 30.45%, 0.91 34.8%, 0.95 39.15%, 1 43.5%, 1)"

export function useKeyboardSlide(bar: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let height = window.innerHeight
    let width = window.innerWidth
    /** The keyboard is on its way down until `until`, and takes `duration`. */
    let down: { duration: number; until: number } | null = null

    let timer = 0
    // The page is held at the window's height as JavaScript last saw it, or a
    // grown window is drawn with the box at its new bottom before it can move.
    const page = () => bar.current?.parentElement
    const stop = () => {
      down = null
      clearTimeout(timer)
      page()?.style.removeProperty("height")
      bar.current?.getAnimations().forEach((move) => move.cancel())
    }
    const hide = (e: Event) => {
      const duration = (e as CustomEvent<unknown>).detail
      if (typeof duration !== "number" || !(duration > 0)) return
      down = { duration, until: performance.now() + duration + 200 }
      page()?.style.setProperty("height", `${height}px`)
      clearTimeout(timer)
      timer = window.setTimeout(stop, duration + 200)
    }
    const resize = () => {
      const taller = window.innerHeight - height
      const turned = window.innerWidth !== width
      height = window.innerHeight
      width = window.innerWidth
      if (!down || performance.now() > down.until) return
      page()?.style.setProperty("height", `${height}px`)
      if (turned || taller <= 0) return
      // Added up: a drag that lets go gives a small step and then a large one.
      bar.current?.animate(
        [
          { transform: `translateY(${-taller}px)` },
          { transform: "translateY(0px)" },
        ],
        { duration: down.duration, easing: EASING, composite: "add" }
      )
    }

    window.addEventListener("plato-keyboard-hide", hide)
    window.addEventListener("plato-keyboard-hidden", stop)
    window.addEventListener("plato-keyboard-show", stop)
    window.addEventListener("resize", resize)
    return () => {
      window.removeEventListener("plato-keyboard-hide", hide)
      window.removeEventListener("plato-keyboard-hidden", stop)
      window.removeEventListener("plato-keyboard-show", stop)
      window.removeEventListener("resize", resize)
      stop()
    }
  }, [bar])
}
