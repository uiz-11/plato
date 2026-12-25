// The pictures of a chat (v3 T006; D85–D92): what the server takes, and what
// it gives back. The browser makes both copies; nothing here decodes one.

import { crc32 } from "node:zlib"

import { and, asc, eq, inArray } from "drizzle-orm"

import type { Db } from "@/lib/db/client"
import { entry, picture } from "@/lib/db/schema"

export const MAX_PICTURES = 4
export const MAX_PICTURE = 1024 * 1024
export const MAX_SIDE = 2000
/** The small copy: twice the most the page shows; WebKit can need 432 KB (D89). */
export const MAX_SMALL = 512 * 1024
export const SMALL = { width: 660, height: 640 }
/** Four pictures, their small copies and 10,000 characters fit. */
export const MAX_FORM = 7 * 1024 * 1024
/** The most pictures one call gives the teacher (D92). */
export const MAX_GIVEN = 8

export type PictureType = "image/jpeg" | "image/png"
export interface Size {
  width: number
  height: number
}
/** A picture as the page is told of it (D86). */
export interface Shown extends Size {
  id: number
}
export interface Checked extends Size {
  type: PictureType
  data: Buffer
  small: Buffer
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** The size of a whole PNG: every chunk with its checksum, up to `IEND`. */
function pngSize(data: Buffer): Size | null {
  let at = PNG.length
  let size: Size | null = null
  let drawn = false
  while (at + 12 <= data.length) {
    const length = data.readUInt32BE(at)
    const end = at + 12 + length
    if (end > data.length) return null
    const name = data.toString("latin1", at + 4, at + 8)
    if (crc32(data.subarray(at + 4, end - 4)) !== data.readUInt32BE(end - 4))
      return null
    if (!size) {
      if (name !== "IHDR" || length !== 13) return null
      size = {
        width: data.readUInt32BE(at + 8),
        height: data.readUInt32BE(at + 12),
      }
    }
    drawn ||= name === "IDAT" && length > 0
    if (name === "IEND") return drawn && end === data.length ? size : null
    at = end
  }
  return null
}

/** Where the marker after a scan's data starts, or -1. */
function afterScan(data: Buffer, from: number): number {
  for (let at = from; at + 1 < data.length; at++) {
    if (data[at] !== 0xff) continue
    const next = data[at + 1]
    // A stuffed 0xff, or a restart mark inside the scan.
    if (next === 0 || (next >= 0xd0 && next <= 0xd7)) at++
    else if (next !== 0xff) return at
  }
  return -1
}

/** The size of a whole JPEG: its frame, a scan, and the end mark last. */
function jpegSize(data: Buffer): Size | null {
  let at = 2
  let size: Size | null = null
  let scanned = false
  while (at + 1 < data.length) {
    if (data[at] !== 0xff) return null
    const mark = data[at + 1]
    if (mark === 0xff) {
      at++
      continue
    }
    if (mark === 0xd9) return scanned && at + 2 === data.length ? size : null
    if (at + 4 > data.length) return null
    const end = at + 2 + data.readUInt16BE(at + 2)
    if (end < at + 4 || end > data.length) return null
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) {
      if (end < at + 9) return null
      size = {
        width: data.readUInt16BE(at + 7),
        height: data.readUInt16BE(at + 5),
      }
    }
    at = end
    if (mark === 0xda) {
      if (!size) return null
      const next = afterScan(data, at)
      scanned = next > at
      if (!scanned) return null
      at = next
    }
  }
  return null
}

/** What the bytes are, never what was said of them; null for anything else. */
export function read(data: Buffer): (Size & { type: PictureType }) | null {
  const type = data.subarray(0, PNG.length).equals(PNG)
    ? "image/png"
    : data[0] === 0xff && data[1] === 0xd8
      ? "image/jpeg"
      : null
  if (!type) return null
  const size = type === "image/png" ? pngSize(data) : jpegSize(data)
  return size && size.width > 0 && size.height > 0 ? { type, ...size } : null
}

/** The pictures of a message, or why they are refused (D90). */
export function check(
  pictures: Buffer[],
  smalls: Buffer[]
): Checked[] | string {
  if (pictures.length > MAX_PICTURES)
    return `A message has at most ${MAX_PICTURES} pictures`
  if (pictures.length !== smalls.length)
    return "Send one small copy for each picture"
  const checked: Checked[] = []
  for (const [i, data] of pictures.entries()) {
    const is = read(data)
    if (!is) return `Picture ${i + 1} is not a whole JPEG or PNG`
    if (data.length > MAX_PICTURE) return `Picture ${i + 1} is over 1 MB`
    if (is.width > MAX_SIDE || is.height > MAX_SIDE)
      return `Picture ${i + 1} is over ${MAX_SIDE} px on a side`
    const small = read(smalls[i])
    if (
      small?.type !== "image/jpeg" ||
      smalls[i].length > MAX_SMALL ||
      small.width > SMALL.width ||
      small.height > SMALL.height
    )
      return `The small copy of picture ${i + 1} is not a JPEG of at most ${SMALL.width} × ${SMALL.height} and 512 KB`
    checked.push({ ...is, data, small: smalls[i] })
  }
  return checked
}

/** Saves a message's pictures, in the transaction that saves the message. */
export function insertPictures(
  db: Db,
  entryId: number,
  pictures: Checked[]
): void {
  for (const [position, p] of pictures.entries())
    db.insert(picture)
      .values({ entryId, position, ...p })
      .run()
}

/** The pictures of these entries, without their bytes. */
export function picturesOf(db: Db, entryIds: number[]): Map<number, Shown[]> {
  const found = new Map<number, Shown[]>()
  if (!entryIds.length) return found
  for (const { entryId, ...shown } of db
    .select({
      entryId: picture.entryId,
      id: picture.id,
      width: picture.width,
      height: picture.height,
    })
    .from(picture)
    .where(inArray(picture.entryId, entryIds))
    .orderBy(asc(picture.entryId), asc(picture.position))
    .all())
    found.set(entryId, [...(found.get(entryId) ?? []), shown])
  return found
}

/**
 * One picture of this chat, or its small copy; null for any other. The id is
 * the whole of `id` as Plato writes it: `17`, never `017` or `17abc`.
 */
export function pictureOf(
  db: Db,
  lessonId: string,
  id: string,
  small = false
): { type: PictureType; data: Buffer } | null {
  if (!/^[1-9]\d{0,14}$/.test(id)) return null
  const row = db
    .select({
      type: picture.type,
      data: small ? picture.small : picture.data,
    })
    .from(picture)
    .innerJoin(entry, eq(entry.id, picture.entryId))
    .where(and(eq(picture.id, Number(id)), eq(entry.lessonId, lessonId)))
    .get()
  if (!row) return null
  return { type: small ? "image/jpeg" : row.type, data: row.data }
}
