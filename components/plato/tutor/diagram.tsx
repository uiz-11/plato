"use client"

import { useMemo } from "react"

import type { Arrow, Box, Look } from "@/lib/tutor/pieces"
import { BOX_H, WORDS_H, layoutDiagram, lineOf } from "@/lib/diagram/layout"

import { useWords } from "@/components/plato/words"
import type { Words } from "@/lib/words"
import type { Blue } from "@/lib/words/list"

import { Prose } from "./prose"

// v2 T003: a diagram on the page (plan: Diagrams; wireframes details, B).
// The layout is a pure function, so the server draws the same picture as the
// browser. D33: one picture to a screen reader, so what is inside is hidden.

/** D33: the description, then the words of each blue box in the tutor's order. */
export function diagramName(
  w: Words,
  description: string,
  boxes: Box[]
): string {
  const blue: Blue[] = []
  for (const b of boxes) {
    if (b.look === "focus") blue.push({ words: b.words })
    if (b.small?.look === "focus")
      blue.push({ words: b.small.words, at: b.words })
  }
  return w["names.trafficEntersTheMeshIn"](description, blue)
}

const fill = (look?: Look) =>
  look === "focus"
    ? "var(--diagram-focus-ground)"
    : look === "quiet"
      ? "var(--diagram-quiet-ground)"
      : "var(--background)"
const stroke = (look?: Look) =>
  look === "focus" ? "var(--diagram-focus)" : "currentColor"

export function Diagram({
  boxes,
  arrows,
  description,
  cites,
}: {
  boxes: Box[]
  arrows: Arrow[]
  description: string
  /** As in `Prose`. */
  cites?: boolean
}) {
  const w = useWords()
  // The lesson's page renders again on every key typed in its box; a layout
  // can take hundreds of ms (D30), so it runs only when the diagram changes.
  const layout = useMemo(
    () => layoutDiagram({ boxes, arrows }),
    [boxes, arrows]
  )
  // D159: a diagram that is not drawn shows its description as the lesson's
  // text does, at its size, with [fN] as a source number.
  if (layout.kind === "description")
    return (
      <div data-diagram="description" data-reason={layout.reason}>
        <Prose cites={cites}>{description}</Prose>
      </div>
    )
  return (
    <svg
      data-diagram="drawn"
      role="img"
      aria-label={diagramName(w, description, boxes)}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      width={layout.width}
      height={layout.height}
      className="mx-auto block h-auto w-full text-foreground"
      // D26: each character as wide as the table says at any scale. Without
      // it, Chromium on Linux rounds each to a whole px at the size it draws.
      // The words are centred on their middle (dominant-baseline central),
      // which every browser puts at the same height; a baseline is not.
      style={{
        maxWidth: layout.width,
        fontSize: 14,
        textRendering: "geometricPrecision",
      }}
    >
      {layout.arrows.map((a, i) => {
        const [s, e] = lineOf(a)
        return (
          <g key={i} data-arrow={`${a.from}>${a.to}`} aria-hidden="true">
            <path
              data-part="line"
              d={`M${s.x} ${s.y}L${e.x} ${e.y}`}
              stroke="currentColor"
              strokeWidth={2}
              fill="none"
            />
            <path
              data-part="head"
              d={`M${a.head[0].x} ${a.head[0].y}L${a.head[1].x} ${a.head[1].y}L${a.head[2].x} ${a.head[2].y}Z`}
              fill="currentColor"
            />
            {a.words && (
              <text
                data-part="words"
                x={a.words.x + a.words.w / 2}
                y={a.words.y + WORDS_H / 2}
                textAnchor="middle"
                dominantBaseline="central"
                fill="currentColor"
              >
                {a.words.text}
              </text>
            )}
          </g>
        )
      })}
      {layout.boxes.map((b, i) => (
        <g
          key={i}
          data-box={b.id}
          data-small={b.small ? "" : undefined}
          data-look={b.look ?? "plain"}
          aria-hidden="true"
        >
          <rect
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            rx={8}
            fill={fill(b.look)}
            stroke={stroke(b.look)}
            strokeWidth={1.5}
          />
          <text
            x={b.x + b.w / 2}
            y={b.y + BOX_H / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fill="currentColor"
          >
            {b.words}
          </text>
        </g>
      ))}
    </svg>
  )
}
