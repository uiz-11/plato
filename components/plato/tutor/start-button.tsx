"use client"

import { useStartSubject } from "@/components/plato/chatgpt/connection-prompts"
import { subjectWords as W } from "@/components/plato/tutor/words"
import { Button } from "@/components/ui/button"

/**
 * Today's **Start** with no subject yet (wireframes C3): the first meeting
 * when ChatGPT is connected, the offer to connect when it is not (D131).
 */
export function StartButton() {
  const start = useStartSubject()
  return (
    <Button onClick={start} className="mt-4 h-11 px-4 md:h-9">
      {W.start}
    </Button>
  )
}
