// Makes the two copies of a picture that are sent (v3 D89, D95): the picture,
// at most 2,000 px on a side and 1 MB, and its small copy. Both are drawn here,
// so no byte of the chosen file leaves the device.

import {
  MAX_PICTURE,
  MAX_SIDE,
  MAX_SMALL,
  SMALL,
  type Size,
} from "@/lib/teacher/limits"

/** Why a picture is refused, the first one of several first (wireframes D). */
export const REFUSALS = ["not", "unread", "long", "many"] as const
export type Refusal = (typeof REFUSALS)[number]

export interface Made {
  data: Blob
  small: Blob
  width: number
  height: number
}

/** JPEG quality is never under the last of these: size goes before quality. */
const QUALITIES = [0.92, 0.86, 0.8]
/** Claude Code makes a picture of about 500 KB smaller by itself (D19). */
const WANTED = 480 * 1024

const fit = ({ width, height }: Size, box: Size): Size => {
  const scale = Math.min(1, box.width / width, box.height / height)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** More than 4 times as high as wide, and it would shrink to less than half (FR-006). */
export const tooLong = ({ width, height }: Size) =>
  height > 4 * width && height > 2 * MAX_SIDE

export const isPicture = (file: Blob) => file.type.startsWith("image/")

type Source = HTMLImageElement | HTMLCanvasElement

/** On white: a JPEG's see-through parts would turn black. */
function draw(source: Source, { width, height }: Size) {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext("2d")!
  c.fillStyle = "#fff"
  c.fillRect(0, 0, width, height)
  c.imageSmoothingQuality = "high"
  c.drawImage(source, 0, 0, width, height)
  return canvas
}

/**
 * Not with `toBlob`: Chromium holds it back until the page has nothing to do,
 * half a second for each, and this takes about 20 ms.
 */
function encode(canvas: HTMLCanvasElement, type: string, quality?: number) {
  const url = canvas.toDataURL(type, quality)
  if (!url.startsWith(`data:${type};base64,`)) throw new Error("not encoded")
  const bytes = atob(url.slice(url.indexOf(",") + 1))
  return new Blob([Uint8Array.from(bytes, (c) => c.charCodeAt(0))], { type })
}

/** A JPEG of `canvas` of at most `most` bytes, smaller in size when it must be. */
function jpeg(canvas: HTMLCanvasElement, most: number, wanted = most) {
  let last = canvas
  for (;;) {
    let made: Blob | null = null
    for (const quality of QUALITIES) {
      made = encode(last, "image/jpeg", quality)
      if (made.size <= wanted) break
    }
    if (made!.size <= most) return { data: made!, canvas: last }
    // From the first one each time, or it gets softer at every step.
    last = draw(canvas, {
      width: Math.max(1, Math.round(last.width * 0.85)),
      height: Math.max(1, Math.round(last.height * 0.85)),
    })
  }
}

/** The picture in `file`, its direction already turned, or null. */
export async function readPicture(
  file: Blob
): Promise<HTMLImageElement | null> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image.naturalWidth && image.naturalHeight ? image : null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const sizeOf = (image: HTMLImageElement): Size => ({
  width: image.naturalWidth,
  height: image.naturalHeight,
})

/** Both copies of a picture that was read. */
export function makePicture(image: HTMLImageElement, type: string): Made {
  const size = fit(sizeOf(image), { width: MAX_SIDE, height: MAX_SIDE })
  const canvas = draw(image, size)
  let out: { data: Blob; canvas: HTMLCanvasElement } | null = null
  // A photo is never smaller as a PNG.
  if (!/jpe?g|hei[cf]|avif/.test(type)) {
    const data = encode(canvas, "image/png")
    if (data.size <= WANTED) out = { data, canvas }
  }
  out ??= jpeg(canvas, MAX_PICTURE, WANTED)
  const small = jpeg(draw(canvas, fit(size, SMALL)), MAX_SMALL)
  return {
    data: out.data,
    small: small.data,
    width: out.canvas.width,
    height: out.canvas.height,
  }
}
