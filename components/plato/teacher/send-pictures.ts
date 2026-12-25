// Sends a message with pictures (v3 D88, D98). `fetch` does not say how much
// has left the device, and an upload may take longer than an answer may.

import type { BoxPicture } from "@/lib/tutor/picture-store"

/** An upload that moves nothing for this long, or no answer after it, failed. */
export const STILL_MS = 5_000

export function sendPictures(
  url: string,
  { id, text }: { id: string; text: string },
  pictures: readonly BoxPicture[],
  still = STILL_MS
): Promise<Response> {
  const form = new FormData()
  form.append("id", id)
  form.append("text", text)
  for (const p of pictures) {
    form.append("picture", p.data)
    form.append("small", p.small)
  }
  return new Promise((ok, fail) => {
    const request = new XMLHttpRequest()
    let timer: ReturnType<typeof setTimeout> | undefined
    const moved = () => {
      clearTimeout(timer)
      timer = setTimeout(() => request.abort(), still)
    }
    request.upload.onprogress = moved
    request.upload.onload = moved
    request.onloadend = () => {
      clearTimeout(timer)
      if (!request.status) fail(new Error("no answer"))
      else ok(new Response(request.responseText, { status: request.status }))
    }
    request.open("POST", url)
    moved()
    request.send(form)
  })
}
