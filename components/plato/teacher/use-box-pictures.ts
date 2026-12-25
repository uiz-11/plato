"use client"

// The pictures in the box (v3 D96, D97): adding, refusing and removing them.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import { MAX_PICTURES } from "@/lib/teacher/limits"
import { pictureStore, type InBox } from "@/lib/tutor/picture-store"

import {
  isPicture,
  makePicture,
  readPicture,
  REFUSALS,
  sizeOf,
  tooLong,
  type Refusal,
} from "./make-picture"

const NONE: InBox = { ready: false, pictures: [] }

/**
 * The pictures a paste brings. Words copied with a picture of themselves, as
 * from a table, are words: then the HTML beside it has text. A copied picture's
 * HTML has none, whatever address or file name comes as plain text.
 */
export function pastedFiles(data: DataTransfer): File[] {
  const html = new DOMParser().parseFromString(
    data.getData("text/html"),
    "text/html"
  )
  return html.body.textContent.trim() ? [] : [...data.files]
}

export function useBoxPictures(chatId: string) {
  const store = useMemo(() => pictureStore(chatId), [chatId])
  const { ready, pictures } = useSyncExternalStore(
    store.subscribe,
    store.get,
    () => NONE
  )
  useEffect(() => {
    void store.load()
    const shown = () => {
      if (document.visibilityState === "visible") void store.load()
    }
    document.addEventListener("visibilitychange", shown)
    return () => document.removeEventListener("visibilitychange", shown)
  }, [store])

  const [adding, setAdding] = useState(0)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())

  const add = useCallback(
    (files: readonly File[]) => {
      if (!files.length) return
      setRefusal(null)
      setAdding((n) => n + 1)
      queue.current = queue.current.then(async () => {
        await store.load()
        const why = new Set<Refusal>()
        for (const file of files) {
          if (!isPicture(file)) {
            why.add("not")
            continue
          }
          const image = await readPicture(file)
          if (!image) why.add("unread")
          else if (tooLong(sizeOf(image))) why.add("long")
          else if (store.get().pictures.length >= MAX_PICTURES) why.add("many")
          else
            try {
              await store.add(await makePicture(image, file.type))
            } catch {
              why.add("unread")
            }
        }
        setAdding((n) => n - 1)
        setRefusal(REFUSALS.find((r) => why.has(r)) ?? null)
      })
    },
    [store]
  )
  /** The box changed: the line about a refused picture goes (wireframes D). */
  const changed = useCallback(() => setRefusal(null), [])
  const remove = useCallback(
    (id: string) => {
      setRefusal(null)
      store.remove([id])
    },
    [store]
  )

  return {
    store,
    pictures,
    /** Nothing can be sent yet: a picture would be left behind. */
    waits: !ready || adding > 0,
    refusal,
    add,
    remove,
    changed,
  }
}
