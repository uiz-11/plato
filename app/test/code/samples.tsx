"use client"

import { useState } from "react"

import { ChatProse } from "@/components/plato/teacher/chat-prose"
import { CODE_SAMPLES } from "@/test/code-samples"

/** The blocks, and a button that draws them all again, as a new message will. */
export function Samples() {
  const [drawn, setDrawn] = useState(0)
  // New every time, as a caller's labels may be.
  const labels = { copy: "Copy", copied: "Copied", terminal: "Terminal" }
  return (
    <>
      {CODE_SAMPLES.map(({ id, markdown }) => (
        <section key={id} id={id}>
          <ChatProse labels={labels} className={`drawn-${drawn}`}>
            {markdown}
          </ChatProse>
        </section>
      ))}
      <button
        type="button"
        id="redraw"
        className="min-h-11 min-w-11"
        onClick={() => setDrawn(drawn + 1)}
      >
        Draw again ({drawn})
      </button>
    </>
  )
}
