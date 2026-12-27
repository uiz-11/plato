// The box goes down with the phone's keyboard (v3.1 D70). The phone app gives
// the page its full height as soon as the keyboard starts down, and says how
// long that takes; the bar under the chat moves there in that time.

import { useEffect, type RefObject } from "react"

/** Close to the curve of the keyboard of iOS. */
const EASING = "cubic-bezier(0.38, 0.7, 0.125, 1)"

export function useKeyboardSlide(bar: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let height = window.innerHeight
    let width = window.innerWidth
    /** The keyboard is on its way down until `until`, and takes `duration`. */
    let down: { duration: number; until: number } | null = null

    const stop = () => {
      down = null
      bar.current?.getAnimations().forEach((move) => move.cancel())
    }
    const hide = (e: Event) => {
      const duration = (e as CustomEvent<unknown>).detail
      if (typeof duration !== "number" || !(duration > 0)) return
      down = { duration, until: performance.now() + duration + 200 }
    }
    const resize = () => {
      const taller = window.innerHeight - height
      const turned = window.innerWidth !== width
      height = window.innerHeight
      width = window.innerWidth
      if (turned || taller <= 0 || !down || performance.now() > down.until)
        return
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
