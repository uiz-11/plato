"use client"

// Long chats (v3 plan): a message far from the screen stays in the page but is
// not laid out or drawn. Each is laid out once first and only then gets `auto`,
// with the height it was measured at: with a guessed one, WebKit moves the page
// while the learner scrolls up.

import { useLayoutEffect, useRef, type RefObject } from "react"

const all = (area: HTMLElement) =>
  area.querySelectorAll<HTMLElement>("[data-entry]")

const keep = (el: HTMLElement, height: number) => {
  el.style.containIntrinsicBlockSize = `${height}px`
}

/**
 * Only one far from the screen is told to skip: `auto` also cuts off what
 * reaches outside a message, such as the touch area of Copy.
 */
const skip = (el: HTMLElement) => {
  el.style.contentVisibility = el.dataset.near ? "" : "auto"
}

interface Watching {
  sizes: ResizeObserver
  near: IntersectionObserver
}

/** Measures those not measured yet, and those whose parts have changed. */
function measure(area: HTMLElement, { sizes, near }: Watching) {
  const due = [...all(area)].filter(
    (el) => el.dataset.sized !== String(el.childElementCount)
  )
  // All are laid out, then read, then written: one layout, not one for each.
  for (const el of due) el.style.contentVisibility = ""
  const heights = due.map((el) => el.getBoundingClientRect().height)
  due.forEach((el, i) => {
    keep(el, heights[i])
    skip(el)
    el.dataset.sized = String(el.childElementCount)
    sizes.observe(el)
    near.observe(el)
  })
}

export function useSkipFar(
  areaRef: RefObject<HTMLDivElement | null>,
  /** What the area shows: new messages are measured when it changes. */
  entries: readonly unknown[]
) {
  const watching = useRef<Watching>(null)
  useLayoutEffect(() => {
    const area = areaRef.current
    if (!area) return
    let width = area.clientWidth
    // One on the screen can still change its height. Only those are believed:
    // for one not drawn, WebKit can report the height it had at the old width.
    const sizes = new ResizeObserver((seen) => {
      const view = area.getBoundingClientRect()
      for (const { target } of seen) {
        const at = target.getBoundingClientRect()
        if (at.bottom > view.top && at.top < view.bottom)
          keep(target as HTMLElement, at.height)
      }
    })
    // Half a screen above and below: before the learner gets there.
    const near = new IntersectionObserver(
      (seen) => {
        for (const { target, isIntersecting } of seen) {
          const el = target as HTMLElement
          if (isIntersecting) el.dataset.near = "1"
          else delete el.dataset.near
          skip(el)
        }
      },
      { root: area, rootMargin: "50% 0px" }
    )
    const both = { sizes, near }
    watching.current = both
    const again = () => {
      for (const el of all(area)) delete el.dataset.sized
      measure(area, both)
    }
    // A new width breaks the lines anew, also of those not drawn.
    const widths = new ResizeObserver(() => {
      if (area.clientWidth === width) return
      width = area.clientWidth
      again()
    })
    widths.observe(area)
    // So does a font that comes late, as a formula's does. WebKit says only
    // that one has started to load, so its end is waited for.
    let gone = false
    const later = () =>
      void document.fonts.ready.then(() => {
        if (!gone) again()
      })
    document.fonts.addEventListener("loading", later)
    again()
    // One may be on its way already.
    if (document.fonts.status === "loading") later()
    return () => {
      sizes.disconnect()
      near.disconnect()
      widths.disconnect()
      gone = true
      document.fonts.removeEventListener("loading", later)
    }
  }, [areaRef])
  useLayoutEffect(() => {
    const area = areaRef.current
    if (area && watching.current) measure(area, watching.current)
  }, [areaRef, entries])
}
