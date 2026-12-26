"use client"

// The teacher's Markdown in the chat: as in a lesson, with code coloured and a
// Copy button (v3 FR-004; T005). Lessons keep `Prose` as it is.

import type { Element } from "hast"
import { createContext, useContext } from "react"

import { Prose } from "@/components/plato/tutor/prose"

import { CodeBlock, type CodeLabels } from "./code-block"

/** A fenced or indented block: what Copy takes is the block's source. */
export function source(pre: Element): { code: string; language?: string } {
  const code = pre.children.find(
    (child): child is Element => child.type === "element"
  )
  const classes = code?.properties.className
  const language = Array.isArray(classes)
    ? classes.map(String).find((c) => c.startsWith("language-"))
    : undefined
  return {
    // Markdown ends a block's text with a line break the source did not have.
    code: (code ?? pre).children
      .map((child) => (child.type === "text" ? child.value : ""))
      .join("")
      .replace(/\n$/, ""),
    language: language?.slice("language-".length),
  }
}

const Labels = createContext<CodeLabels | null>(null)

// Made once, not in `ChatProse`: a new function each time would be a new
// component to React, which would rebuild every block on each redraw.
function Pre({ node }: { node: Element }) {
  return <CodeBlock {...source(node)} labels={useContext(Labels)!} />
}

export function ChatProse({
  children,
  labels,
  className,
}: {
  children: string
  labels: CodeLabels
  className?: string
}) {
  return (
    <Labels value={labels}>
      <Prose className={className} pre={Pre} cites={false}>
        {children}
      </Prose>
    </Labels>
  )
}
