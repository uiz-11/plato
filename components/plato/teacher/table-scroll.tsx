"use client"

// A table of the teacher's (v3 FR-004). One wider than the column scrolls
// sideways on its own, and then it can be reached by keyboard.

import { useEffect, useRef, useState, type ComponentProps } from "react"

export function TableScroll(props: ComponentProps<"table">) {
  const frame = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  useEffect(() => {
    const el = frame.current!
    const observer = new ResizeObserver(() =>
      setScrolls(el.scrollWidth > el.clientWidth)
    )
    observer.observe(el)
    // The table can widen without its frame: it streams in, or a font arrives.
    observer.observe(el.firstElementChild!)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={frame}
      tabIndex={scrolls ? 0 : undefined}
      className="plato-table focus-ring"
    >
      <table {...props} />
    </div>
  )
}
