"use client"

// The teacher's Markdown in the chat: as in a lesson, with code coloured and a
// Copy button (v3 FR-004; T005). Lessons keep `Prose` as it is.

import type { Element } from "hast"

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
    <Prose
      className={className}
      pre={({ node }) => <CodeBlock {...source(node)} labels={labels} />}
    >
      {children}
    </Prose>
  )
}
