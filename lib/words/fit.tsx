// Keeping numbers and the end of a title on one line (v2.1 T003, D44, D45).

import type { ReactNode } from "react"

/** A phrase that never breaks inside: 第 1 课, 12 月 3 日, 约 15 分钟. */
export function Nowrap({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>
}

/**
 * The last run of up to two Han characters, with an opening bracket or quote
 * right before it and every mark after it (D44).
 */
export const TAIL = /[\p{Ps}\p{Pi}]*\p{Script=Han}{1,2}[\p{P}\p{S}]*$/u

/** The part of `text` `keepEnd` keeps together, or "" when there is none. */
export function tailOf(text: string): string {
  return TAIL.exec(text)?.[0] ?? ""
}

/**
 * `text` with its tail in a no-wrap span, so a title never ends a line with
 * one Chinese character alone. A text whose end is not a Han run comes back as
 * it is.
 */
export function keepEnd(text: string): ReactNode {
  const tail = tailOf(text)
  if (tail === "") return text
  const head = text.slice(0, text.length - tail.length)
  return (
    <>
      {head}
      <Nowrap>{tail}</Nowrap>
    </>
  )
}

/** A line of phrases joined by " · ", each phrase whole and the dots free to break (D45). */
export function splitDots(text: string): ReactNode {
  const parts = text.split(" · ")
  if (parts.length === 1) return <Nowrap>{text}</Nowrap>
  return parts.map((p, i) => (
    <span key={i}>
      {i > 0 && " · "}
      <Nowrap>{p}</Nowrap>
    </span>
  ))
}
