// v3.1 T007: the page's side of the phone app's swipe back. The app says only
// that there was a swipe (decisions D93).

/** How far from the left edge the app takes a finger (D91). */
const EDGE = 16

/** The arrow back, when there is one and nothing covers it (D94, D95). */
function freeArrow(): HTMLElement | null {
  if (document.querySelector("[role=menu],[role=dialog],[role=alertdialog]"))
    return null
  const arrows = document.querySelectorAll<HTMLElement>(
    "[data-slot=back-arrow]"
  )
  for (const arrow of arrows) {
    const box = arrow.getBoundingClientRect()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    if (arrow.contains(document.elementFromPoint(x, y))) return arrow
  }
  return null
}

/**
 * Presses the arrow on a swipe. A finger that goes down at the edge while the
 * arrow is not free keeps its moves to the browser, or the menu would close
 * under the swipe (D98). Nothing is prevented, so what is under it scrolls.
 */
export function listenForSwipeBack(): () => void {
  const stop = new AbortController()
  const on = <K extends keyof WindowEventMap>(
    type: K,
    listener: (event: WindowEventMap[K]) => void
  ) =>
    window.addEventListener(type, listener, {
      capture: true,
      passive: true,
      signal: stop.signal,
    })
  // Followed by the touch events: a pointer is cancelled when a scroll begins,
  // and the finger is still down.
  let held: number | null = null
  on("touchstart", (event) => {
    if (event.touches.length > 1) return
    const finger = event.touches[0]
    held = finger.clientX <= EDGE && !freeArrow() ? finger.identifier : null
  })
  on("touchmove", (event) => {
    if (Array.from(event.changedTouches).some((t) => t.identifier === held))
      event.stopImmediatePropagation()
  })
  on("pointermove", (event) => {
    if (held !== null && event.pointerType === "touch" && event.isPrimary)
      event.stopImmediatePropagation()
  })
  for (const type of ["touchend", "touchcancel"] as const)
    on(type, (event) => {
      if (Array.from(event.changedTouches).some((t) => t.identifier === held))
        held = null
    })
  on("plato-swipe-back" as keyof WindowEventMap, () => freeArrow()?.click())
  return () => stop.abort()
}
