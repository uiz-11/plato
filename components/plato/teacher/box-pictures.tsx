"use client"

// The + of the box and the pictures in it (v3 wireframes A5, A6 and D).

import { PlusIcon, XIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { useWords } from "@/components/plato/words"
import type { Words } from "@/lib/words"
import type { BoxPicture } from "@/lib/chat/picture-store"

import type { Refusal } from "./make-picture"

export const refusalLine = (w: Words, why: Refusal): string =>
  ({
    not: w["chat.onlyPictures"],
    unread: w["chat.cantReadPicture"],
    long: w["chat.pictureTooLong"],
    many: w["chat.upToFourPictures"],
  })[why]

export function AddPictures({
  onAdd,
  still,
}: {
  onAdd: (files: File[]) => void
  /** In a frame: a press does nothing yet. */
  still?: boolean
}) {
  const w = useWords()
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        aria-label={w["names.addPictures"]}
        data-slot="chat-add"
        onClick={() => {
          if (!still) input.current?.click()
        }}
        // In two rows it is level with Send, in a row 40 high.
        className="flex size-11 shrink-0 items-center justify-center rounded-full focus-ring group-data-shut/box:opacity-50 group-data-two/box:-mt-1"
      >
        <PlusIcon className="size-5" />
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-slot="chat-files"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          // The same picture can be chosen again after it was removed.
          e.target.value = ""
          onAdd(files)
        }}
      />
    </>
  )
}

/**
 * The cross that goes would take the focus with it: it moves to the cross
 * beside it, or to +. Not into the text, which would open a phone's keyboard.
 */
function leave(cross: HTMLElement) {
  const item = cross.closest("li")!
  const beside = item.nextElementSibling ?? item.previousElementSibling
  const to =
    beside?.querySelector<HTMLElement>("[data-slot=chat-remove]") ??
    cross
      .closest("[data-slot=chat-box]")
      ?.querySelector<HTMLElement>("[data-slot=chat-add]")
  to?.focus()
}

function Thumb({
  picture,
  onRemove,
}: {
  picture: BoxPicture
  onRemove: () => void
}) {
  const w = useWords()
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const made = URL.createObjectURL(picture.small)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- an address that must be given back
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [picture])
  return (
    <li className="relative h-16 w-24 shrink-0">
      {url && (
        // eslint-disable-next-line @next/next/no-img-element -- a picture on this device
        <img
          src={url}
          alt=""
          className="size-full rounded-md border border-foreground object-cover"
        />
      )}
      <button
        type="button"
        aria-label={w["names.removePicture"]}
        data-slot="chat-remove"
        onClick={(e) => {
          leave(e.currentTarget)
          onRemove()
        }}
        // Drawn 22 across, its middle 1 inside the corner; pressed 44.
        className="group absolute -top-[21px] -right-[21px] flex size-11 items-center justify-center rounded-full outline-none"
      >
        <span className="flex size-[22px] items-center justify-center rounded-full border border-foreground bg-background group-focus-visible:ring-3 group-focus-visible:ring-ring/50">
          <XIcon className="size-3" />
        </span>
      </button>
    </li>
  )
}

export function BoxPictures({
  pictures,
  onRemove,
}: {
  pictures: readonly BoxPicture[]
  onRemove: (id: string) => void
}) {
  const row = useRef<HTMLUListElement>(null)
  // The one added last is in view.
  const count = useRef(pictures.length)
  useEffect(() => {
    if (pictures.length > count.current && row.current)
      row.current.scrollLeft = row.current.scrollWidth
    count.current = pictures.length
  }, [pictures.length])
  if (!pictures.length) return null
  return (
    <ul
      ref={row}
      data-slot="chat-box-pictures"
      className="-mt-2.5 flex gap-3 overflow-x-auto px-3.5 pt-[23px]"
    >
      {pictures.map((p) => (
        <Thumb key={p.id} picture={p} onRemove={() => onRemove(p.id)} />
      ))}
    </ul>
  )
}
