"use client"

// A block of code in the chat: the language, Copy, and the coloured code (v3
// FR-004, wireframes C; T005). The words come from the caller.

import { toJsxRuntime } from "hast-util-to-jsx-runtime"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Fragment, jsx, jsxs } from "react/jsx-runtime"

import { codeLanguage } from "@/lib/teacher/code"
import { highlight } from "@/lib/teacher/highlight"

export interface CodeLabels {
  copy: string
  copied: string
  terminal: string
}

/** How long "Copied" stays (wireframes F). */
export const COPIED_MS = 2000

export function CodeBlock({
  code,
  language,
  labels,
}: {
  code: string
  language?: string
  labels: CodeLabels
}) {
  const known = codeLanguage(language)
  const name = known && (known.label ?? labels.terminal)
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  // Whether the block scrolls, and whether there is more to the right.
  const pre = useRef<HTMLPreElement>(null)
  const [scrolls, setScrolls] = useState(false)
  const [more, setMore] = useState(false)
  function measure() {
    const el = pre.current
    if (!el) return
    setScrolls(el.scrollWidth > el.clientWidth)
    setMore(el.scrollWidth - el.clientWidth - el.scrollLeft >= 1)
  }
  useEffect(() => {
    const el = pre.current
    if (!el) return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    // The code can widen without the box: it streams in, or its font arrives.
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [])
  // Before a long chat tells a far message to skip its layout (use-skip-far):
  // all are laid out then, so the reads cost no layout of their own. Later the
  // observer says nothing of a block never drawn, and WebKit would pass it by
  // with Shift+Tab.
  useLayoutEffect(measure, [code])

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
    } catch {
      // Refused, or a page without a clipboard: it must not say "Copied".
      return
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_MS)
  }

  return (
    <div className="plato-code" data-more={more || undefined}>
      <div className="plato-code-bar">
        <span>{name}</span>
        <button
          type="button"
          className="relative z-10 -my-3 -mr-1 min-h-11 min-w-11 rounded-sm px-1 text-foreground focus-ring"
          onClick={copy}
        >
          <span aria-live="polite">{copied ? labels.copied : labels.copy}</span>
        </button>
      </div>
      <pre
        ref={pre}
        onScroll={measure}
        tabIndex={scrolls ? 0 : undefined}
        className="focus-ring"
      >
        <code className="block w-max min-w-full">
          {known
            ? toJsxRuntime(highlight(known.grammar, code), {
                Fragment,
                jsx,
                jsxs,
              })
            : code}
        </code>
      </pre>
    </div>
  )
}
