"use client"

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * Keeps `data-long` on `root` while its text has `from` lines or more at this
 * width, and `inert` on the links that the collapsed text hides, so neither
 * Tab nor a screen reader stops on them. Returns what ends it.
 *
 * It also runs from the page's HTML, as text, before React has loaded: it must
 * use nothing from outside itself. A size observer reports after layout and
 * before the frame is drawn, also when a streamed page is first shown, so the
 * button is there in the first frame and pushes nothing down later.
 */
function watchLines(root: HTMLElement, from: number): () => void {
  const text = root.firstElementChild as HTMLElement
  const measure = () => {
    const box = text.getBoundingClientRect()
    if (!box.width) return
    const style = getComputedStyle(text)
    // The whole text's height, also while it is collapsed.
    const lines = Math.round(text.scrollHeight / parseFloat(style.lineHeight))
    root.toggleAttribute("data-long", lines >= from)
    const collapsed = text.scrollHeight > text.clientHeight + 1
    const { right, bottom } = text.getBoundingClientRect()
    const em = parseFloat(style.fontSize)
    text.querySelectorAll("a, button").forEach((link) => {
      const r = link.getBoundingClientRect()
      // On the last line shown, the "…" takes the place of what is at its end.
      const under = r.top >= bottom - 1
      const atEnd = r.bottom > bottom - em && r.right > right - em
      link.toggleAttribute("inert", collapsed && (under || atEnd))
    })
  }
  const observer = new ResizeObserver(measure)
  observer.observe(text)
  return () => observer.disconnect()
}

const never = () => () => {}

/**
 * Text that shows its first `lines` lines, with a button for the rest, once it
 * has `from` lines or more. `phoneOnly`: never on a computer. `children` is
 * inline content.
 */
export function ShowMore({
  lines,
  from,
  phoneOnly = false,
  more,
  className,
  textClassName,
  buttonClassName,
  children,
}: {
  lines: number
  from: number
  phoneOnly?: boolean
  /** The button's words while the text is collapsed; then *Show less*. */
  more: string
  className?: string
  textClassName?: string
  buttonClassName?: string
  children: ReactNode
}) {
  const [full, setFull] = useState(false)
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  // React runs no script it adds itself, so the script is only in the server's
  // HTML, and the effect does the work from then on.
  const fromServer = useSyncExternalStore(
    never,
    () => false,
    () => true
  )
  useLayoutEffect(() => watchLines(root.current!, from), [from, full, children])
  return (
    <div
      ref={root}
      className={cn("group/more flex flex-col items-start", className)}
      // The script may have set `data-long` already.
      suppressHydrationWarning
    >
      <p
        id={id}
        style={{ "--lines": lines } as CSSProperties}
        className={cn(
          "w-full",
          textClassName,
          !full &&
            (phoneOnly
              ? "max-md:group-data-long/more:line-clamp-(--lines)"
              : "group-data-long/more:line-clamp-(--lines)")
        )}
      >
        {children}
      </p>
      <Button
        variant="link"
        aria-expanded={full}
        aria-controls={id}
        onClick={() => setFull(!full)}
        className={cn(
          "hidden px-0",
          phoneOnly
            ? "max-md:group-data-long/more:inline-flex"
            : "group-data-long/more:inline-flex",
          buttonClassName
        )}
      >
        {full ? "Show less" : more}
      </Button>
      {fromServer && (
        <script
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: `(${watchLines.toString()})(document.currentScript.parentElement,${from})`,
          }}
        />
      )}
    </div>
  )
}
