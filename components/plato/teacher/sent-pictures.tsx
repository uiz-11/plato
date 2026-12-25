"use client"

// The pictures of a sent message (v3 D99; wireframes D and D1).

import { useEffect, useRef, useState } from "react"

import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { useWords } from "@/components/plato/words"
import type { Size } from "@/lib/teacher/limits"

import { BASE } from "./use-chat-send"

export interface SentPicture extends Size {
  id: number
}

/** The most one picture of a message fills. */
const MOST = { width: 330, height: 320 }
const NEAR = "800px 0px"

const address = (chatId: string, id: number) =>
  `${BASE}/${encodeURIComponent(chatId)}/pictures/${id}`

/** Whether the element has come near what the chat shows. */
function useNear() {
  const ref = useRef<HTMLButtonElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || near) return
    const seen = new IntersectionObserver(
      (found) => {
        if (found.some((f) => f.isIntersecting)) setNear(true)
      },
      { root: el.closest('[data-slot="chat-entries"]'), rootMargin: NEAR }
    )
    seen.observe(el)
    return () => seen.disconnect()
  }, [near])
  return { ref, near }
}

function Picture({
  chatId,
  picture,
  one,
  cut,
}: {
  chatId: string
  picture: SentPicture
  one: boolean
  cut: boolean
}) {
  const w = useWords()
  const { ref, near } = useNear()
  // A copy that could not be fetched is asked for again when Plato is back.
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [wasCut, setWasCut] = useState(cut)
  if (wasCut !== cut) {
    setWasCut(cut)
    if (!cut && failed) {
      setFailed(false)
      setTries(tries + 1)
    }
  }
  const src = address(chatId, picture.id)
  const scale = Math.min(
    1,
    MOST.width / picture.width,
    MOST.height / picture.height
  )
  const [width, height] = [picture.width, picture.height].map((side) =>
    Math.max(1, Math.round(side * scale))
  )
  return (
    <Dialog>
      <DialogTrigger
        render={
          <button
            ref={ref}
            type="button"
            aria-label={w["names.openPicture"]}
            data-slot="chat-picture"
            className={
              one
                ? "block max-w-full overflow-hidden rounded-lg border border-foreground focus-ring"
                : "block h-16 w-24 overflow-hidden rounded-md border border-foreground focus-ring"
            }
            style={
              one
                ? {
                    width,
                    aspectRatio: `${width} / ${height}`,
                  }
                : undefined
            }
          />
        }
      >
        {near && !failed && (
          // eslint-disable-next-line @next/next/no-img-element -- behind the passcode, never optimised
          <img
            key={tries}
            src={`${src}?small`}
            alt=""
            onError={() => setFailed(true)}
            className="size-full object-cover"
          />
        )}
      </DialogTrigger>
      {/* Centred by its margins: from the middle of the window, as other
          dialogs are, it could be only half as wide. */}
      <DialogContent className="inset-0 top-0 left-0 m-auto h-fit w-fit max-w-[calc(100vw-2rem)] translate-x-0 translate-y-0 gap-0 p-0 sm:max-w-[calc(100vw-2rem)]">
        <DialogTitle className="sr-only">{w["subjects.picture"]}</DialogTitle>
        {/* eslint-disable-next-line @next/next/no-img-element -- behind the passcode, never optimised */}
        <img
          src={src}
          alt=""
          width={picture.width}
          height={picture.height}
          data-slot="chat-picture-large"
          className="h-auto max-h-[calc(100svh-2rem)] w-auto max-w-full rounded-xl object-contain"
        />
      </DialogContent>
    </Dialog>
  )
}

export function SentPictures({
  chatId,
  pictures,
  cut,
}: {
  chatId: string
  pictures: readonly SentPicture[]
  /** Plato can't be reached. */
  cut: boolean
}) {
  return (
    <div className="my-1 flex flex-wrap gap-3">
      {pictures.map((p) => (
        <Picture
          key={p.id}
          chatId={chatId}
          picture={p}
          one={pictures.length === 1}
          cut={cut}
        />
      ))}
    </div>
  )
}
