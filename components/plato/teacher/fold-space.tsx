"use client"

// Where the options fold, the page has to know where it was before React
// changed it (v3.2 D40): a layout effect reads that too late, when the shorter
// page has already pulled the position up.

import { Component, type ReactNode, type RefObject } from "react"

export class FoldSpace extends Component<{
  area: RefObject<HTMLDivElement | null>
  /** The newest options while they are open. */
  open: number | null
  /** After each change of the page, before it is painted. */
  onChange: (top: number, atEnd: boolean, folded: boolean) => void
  children: ReactNode
}> {
  getSnapshotBeforeUpdate() {
    const el = this.props.area.current
    if (!el) return null
    // The space is the area's last child, and is not text to be read.
    const under = (el.lastElementChild as HTMLElement).offsetHeight
    const below = el.scrollHeight - under - el.clientHeight - el.scrollTop
    // The down arrow's own measure (v3 wireframes B).
    return { top: el.scrollTop, atEnd: below <= 24 }
  }
  componentDidUpdate(
    prev: { open: number | null },
    _: unknown,
    was: { top: number; atEnd: boolean } | null
  ) {
    if (was === null) return
    const { open, onChange } = this.props
    onChange(was.top, was.atEnd, prev.open !== null && open !== prev.open)
  }
  render() {
    return this.props.children
  }
}
