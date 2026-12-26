// Sends a message with pictures (v3 D88, D98). `fetch` does not say how much
// has left the device, and an upload may take longer than an answer may.

import type { BoxPicture } from "@/lib/tutor/picture-store"

/** An upload that moves nothing for this long, or no answer after it, failed. */
export const STILL_MS = 5_000

/**
 * The browser counts a byte as sent when the system has taken it, and the system
 * can still hold all it took. So the next report, and after the last byte the
 * answer, also get the time those bytes take at 5 Mbit/s.
 */
const BYTES_PER_MS = 625

export function sendPictures(
  url: string,
  { id, text }: { id: string; text: string },
  pictures: readonly BoxPicture[],
  still = STILL_MS
): Promise<Response> {
  const form = new FormData()
  form.append("id", id)
  form.append("text", text)
  let bytes = 0
  for (const p of pictures) {
    bytes += p.data.size + p.small.size
    form.append("picture", p.data)
    form.append("small", p.small)
  }
  return new Promise((ok, fail) => {
    const request = new XMLHttpRequest()
    let timer: ReturnType<typeof setTimeout> | undefined
    const wait = (ms: number) => {
      clearTimeout(timer)
      timer = setTimeout(() => request.abort(), ms)
    }
    request.upload.onprogress = (e) => wait(still + e.loaded / BYTES_PER_MS)
    request.upload.onload = () => wait(still + bytes / BYTES_PER_MS)
    request.onloadend = () => {
      clearTimeout(timer)
      if (!request.status) fail(new Error("no answer"))
      else ok(new Response(request.responseText, { status: request.status }))
    }
    request.open("POST", url)
    wait(still)
    request.send(form)
  })
}
