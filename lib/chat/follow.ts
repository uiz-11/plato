// Where the page scrolls to while the tutor writes (v2 wireframes B: Scrolling;
// decision D21). Pure: heights and positions in, a position out.

export interface Heights {
  /** The scrolled area's visible height. */
  window: number
  /** Its whole height. */
  content: number
  /** Where the top of the learner's last message is, from the top of the content. */
  lastMessageTop: number
  /** The scroll position now. */
  scrollTop: number
}

/**
 * The position that shows the end of what was written, but never past the
 * point where the learner's last message would leave the top of the window:
 * a long answer is read from its start.
 */
export function followTarget(h: Heights): number {
  const toEnd = Math.max(0, h.content - h.window)
  return Math.min(toEnd, Math.max(0, h.lastMessageTop))
}

/**
 * Whether a scroll of the learner's own stops the following: going up from
 * where the page put itself does, and it stays stopped until their next message.
 */
export function stopsFollowing(previous: number, now: number): boolean {
  return now < previous - 1
}

/** The scrolled area as it was and is when it got shorter (D169). */
export interface Shrink {
  /** Its visible height before and after. */
  before: number
  after: number
  /** Its whole height, the scroll position before, and where the learner's last message starts. */
  content: number
  scrollTop: number
  lastMessageTop: number
  /** The tutor is writing and the page follows it (D21). */
  following: boolean
}

/**
 * Where the area scrolls to when it gets shorter, as when the keyboard comes
 * up: what was at its bottom stays there, or, while it follows the writing,
 * where D21 puts it for the new height.
 */
export function keepOnShrink(s: Shrink): number {
  const end = Math.max(0, s.content - s.after)
  const target = s.following
    ? followTarget({
        window: s.after,
        content: s.content,
        lastMessageTop: s.lastMessageTop,
        scrollTop: s.scrollTop,
      })
    : s.scrollTop + Math.max(0, s.before - s.after)
  return Math.min(end, Math.max(0, target))
}

/**
 * The empty space under the last message that holds the scroll position `top`
 * once the options have folded (v3.2 D41). `content` is without the space.
 */
export function spaceFor(top: number, window: number, content: number): number {
  return Math.max(0, top + window - content)
}

/**
 * `top`, moved just enough that the message from `from` to `to` shows whole,
 * upwards too (v3.2 D42). Of one taller than the window, its start shows.
 */
export function showing(
  top: number,
  window: number,
  from: number,
  to: number
): number {
  return Math.min(from, Math.max(top, to - window))
}
