import { randomBytes } from "node:crypto"
import { crc32, deflateSync } from "node:zlib"

const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}

export function chunk(name: string, data = Buffer.alloc(0)): Buffer {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data])
  return Buffer.concat([u32(data.length), body, u32(crc32(body))])
}

export const PNG_HEAD = Buffer.from("89504e470d0a1a0a", "hex")

/**
 * A whole PNG of one grey, of exactly `bytes` when given: what is missing is
 * a private chunk that starts with `mark`.
 */
export function png(
  width: number,
  height: number,
  { bytes, mark = "" }: { bytes?: number; mark?: string } = {}
): Buffer {
  const head = Buffer.concat([
    u32(width),
    u32(height),
    Buffer.from([8, 0, 0, 0, 0]),
  ])
  const rows = Buffer.alloc((width + 1) * height)
  const parts = [
    PNG_HEAD,
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND"),
  ]
  const has = Buffer.concat(parts).length
  if (bytes === undefined && !mark) return Buffer.concat(parts)
  const extra = Buffer.alloc((bytes ?? has + 12 + mark.length) - has - 12)
  randomBytes(extra.length).copy(extra)
  extra.write(mark)
  parts.splice(2, 0, chunk("plTo", extra))
  return Buffer.concat(parts)
}

const segment = (mark: number, data: Buffer) => {
  const length = Buffer.alloc(2)
  length.writeUInt16BE(data.length + 2)
  return Buffer.concat([Buffer.from([0xff, mark]), length, data])
}

/**
 * A JPEG in its outer form only (a frame, a scan, the end mark), of exactly
 * `bytes`; the scan starts with `mark`. Enough for the server, which reads no
 * more than that; a browser cannot draw it.
 */
export function jpeg(
  width: number,
  height: number,
  { bytes = 400, mark = "" }: { bytes?: number; mark?: string } = {}
): Buffer {
  const frame = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0])
  frame.writeUInt16BE(height, 1)
  frame.writeUInt16BE(width, 3)
  const head = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xc0, frame),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
  ])
  const scan = randomBytes(bytes - head.length - 2).map((b) =>
    b === 0xff ? 0 : b
  )
  Buffer.from(scan.buffer, scan.byteOffset).write(mark)
  return Buffer.concat([head, scan, Buffer.from([0xff, 0xd9])])
}

export const picture = (mark = "", bytes?: number) =>
  png(40, 30, { mark, bytes })
export const small = (mark = "") => jpeg(40, 30, { mark })
