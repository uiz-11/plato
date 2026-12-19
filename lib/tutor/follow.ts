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
