// Pictures not sent yet, kept in the browser's IndexedDB beside the text (v3
// D97), read by the page as an external store. Client-side; no server imports.

import type { Size } from "@/lib/teacher/limits"

import { makeId } from "./draft"

export interface BoxPicture extends Size {
  id: string
  data: Blob
  small: Blob
}
export interface InBox {
  /** Whether what this device keeps was read back: nothing is sent before. */
  ready: boolean
  pictures: readonly BoxPicture[]
}

/** A row: bytes, because WebKit has lost blobs that were kept as they are. */
interface Row extends Size {
  id: string
  chatId: string
  at: number
  type: string
  data: ArrayBuffer
  small: ArrayBuffer
}

const NAME = "plato.pictures"
const ROWS = "unsent"
const OPEN_MS = 3000
const NOTHING: InBox = { ready: false, pictures: [] }

const listeners = new Set<() => void>()
const boxes = new Map<string, InBox>()
/** The ids that only this page has: the browser would not keep them. */
const loose = new Set<string>()
/** The ids that left the box: a read asked for before that still has them. */
const left = new Set<string>()
/** The place of the newest row read or written: the next one comes after it. */
let lastAt = 0

function set(chatId: string, box: InBox) {
  boxes.set(chatId, box)
  for (const l of listeners) l()
}

/** An open is past its time and still unanswered: none is waited for again. */
let stuck = false

function open(): Promise<IDBDatabase> {
  if (stuck) return Promise.reject(new Error("IndexedDB does not answer"))
  return new Promise((ok, fail) => {
    const asked = indexedDB.open(NAME, 1)
    asked.onupgradeneeded = () =>
      asked.result
        .createObjectStore(ROWS, { keyPath: "id" })
        .createIndex("chatId", "chatId")
    // WebKit can leave this unanswered. The browser then keeps nothing, or
    // nothing could be sent: what the box holds would never be known.
    const late = setTimeout(() => {
      stuck = true
      fail(new Error("IndexedDB did not answer"))
      // Only late: what is asked from now on is kept again.
      asked.onsuccess = () => {
        stuck = false
        asked.result.close()
      }
      asked.onerror = () => {
        stuck = false
      }
    }, OPEN_MS)
    asked.onsuccess = () => {
      clearTimeout(late)
      ok(asked.result)
    }
    asked.onerror = () => {
      clearTimeout(late)
      fail(asked.error)
    }
  })
}

/** One after another, so a read never misses a write that was asked before it. */
let queue: Promise<unknown> = Promise.resolve()

function inRows<T>(
  mode: IDBTransactionMode,
  act: (rows: IDBObjectStore) => IDBRequest<T> | void
): Promise<T | undefined> {
  const done = queue.then(async () => {
    const db = await open()
    try {
      return await new Promise<T | undefined>((ok, fail) => {
        const t = db.transaction(ROWS, mode)
        const asked = act(t.objectStore(ROWS))
        t.oncomplete = () => ok(asked?.result)
        t.onerror = t.onabort = () => fail(t.error)
      })
    } finally {
      db.close()
    }
  })
  queue = done.catch(() => {})
  return done
}

function removeOf(chatId: string) {
  return inRows("readwrite", (rows) => {
    const asked = rows.index("chatId").openKeyCursor(IDBKeyRange.only(chatId))
    asked.onsuccess = () => {
      const at = asked.result
      if (!at) return
      rows.delete(at.primaryKey)
      at.continue()
    }
  })
}

export interface PictureStore {
  subscribe: (listener: () => void) => () => void
  get: () => InBox
  /** Reads back what this device keeps; another tab may have sent some. */
  load: () => Promise<void>
  /** After `load`, which gives the new one its place. */
  add: (made: Omit<BoxPicture, "id">) => Promise<void>
  remove: (ids: readonly string[]) => void
  /** Removes all this device keeps for the chat, read back or not. */
  clear: () => void
}

export function pictureStore(chatId: string): PictureStore {
  const get = () => boxes.get(chatId) ?? NOTHING
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get,
    async load() {
      let rows: Row[] = []
      try {
        rows =
          (await inRows("readonly", (r) =>
            r.index("chatId").getAll(IDBKeyRange.only(chatId))
          )) ?? []
      } catch {
        // The page has what it was given.
        for (const p of get().pictures) loose.add(p.id)
      }
      for (const row of rows) lastAt = Math.max(lastAt, row.at)
      const had = get().pictures
      const kept = rows
        .filter((row) => !left.has(row.id))
        .sort((a, b) => a.at - b.at)
        .map(
          (row): BoxPicture =>
            had.find((p) => p.id === row.id) ?? {
              id: row.id,
              width: row.width,
              height: row.height,
              data: new Blob([row.data], { type: row.type }),
              small: new Blob([row.small], { type: "image/jpeg" }),
            }
        )
      set(chatId, {
        ready: true,
        pictures: [...kept, ...had.filter((p) => loose.has(p.id))],
      })
    },
    async add(made) {
      const picture = { id: makeId(), ...made }
      loose.add(picture.id)
      set(chatId, { ...get(), pictures: [...get().pictures, picture] })
      const at = ++lastAt
      try {
        const [data, small] = await Promise.all([
          made.data.arrayBuffer(),
          made.small.arrayBuffer(),
        ])
        // Removed or sent meanwhile.
        if (!get().pictures.includes(picture)) return
        await inRows("readwrite", (rows) => {
          rows.put({
            id: picture.id,
            chatId,
            at,
            type: made.data.type,
            width: made.width,
            height: made.height,
            data,
            small,
          } satisfies Row)
        })
        loose.delete(picture.id)
      } catch {
        // The page keeps it while it is open.
      }
    },
    remove(ids) {
      for (const id of ids) left.add(id)
      set(chatId, {
        ...get(),
        pictures: get().pictures.filter((p) => !left.has(p.id)),
      })
      void inRows("readwrite", (rows) => {
        for (const id of ids) rows.delete(id)
      }).catch(() => {})
    },
    clear() {
      for (const p of get().pictures) left.add(p.id)
      set(chatId, { ...get(), pictures: [] })
      void removeOf(chatId).catch(() => {})
    },
  }
}

/** The chats this device keeps pictures for. */
export async function chatsWithPictures(): Promise<string[]> {
  const ids = new Set<string>()
  try {
    await inRows("readonly", (rows) => {
      const asked = rows.index("chatId").openKeyCursor(null, "nextunique")
      asked.onsuccess = () => {
        const at = asked.result
        if (!at) return
        ids.add(String(at.key))
        at.continue()
      }
    })
  } catch {
    // Nothing is kept there.
  }
  return [...ids]
}
