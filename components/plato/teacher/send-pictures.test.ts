import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { sendPictures, STILL_MS } from "./send-pictures"

/** A request whose upload and end the test drives. */
class Request {
  static last: Request
  upload: {
    onprogress?: (e: { loaded: number }) => void
    onload?: () => void
  } = {}
  onloadend?: () => void
  status = 0
  responseText = ""
  aborted = false
  constructor() {
    Request.last = this
  }
  open() {}
  send() {}
  abort() {
    this.aborted = true
    this.onloadend?.()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("XMLHttpRequest", Request)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Ten seconds' worth at 5 Mbit/s, in the picture and its small copy. */
const PICTURE = {
  data: new Blob([new Uint8Array(6_000_000)]),
  small: new Blob([new Uint8Array(250_000)]),
}

function sent() {
  const done = sendPictures("/say", { id: "1", text: "" }, [PICTURE as never])
  const failed = done.then(
    () => false,
    () => true
  )
  return { request: Request.last, failed }
}

describe("sendPictures", () => {
  it("waits on while the upload still moves", async () => {
    const { request } = sent()
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(4_000)
      request.upload.onprogress!({ loaded: 0 })
    }
    expect(request.aborted).toBe(false)
  })

  it("fails 5 s after an upload stops moving", async () => {
    const { request, failed } = sent()
    await vi.advanceTimersByTimeAsync(4_000)
    request.upload.onprogress!({ loaded: 0 })
    await vi.advanceTimersByTimeAsync(STILL_MS - 1)
    expect(request.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await failed).toBe(true)
  })

  it("waits for the bytes the system has taken before it calls an upload stopped", async () => {
    const { request, failed } = sent()
    // 2.5 MB at once: 4 s more at 5 Mbit/s, with nothing to report meanwhile.
    request.upload.onprogress!({ loaded: 2_500_000 })
    await vi.advanceTimersByTimeAsync(STILL_MS + 4_000 - 1)
    expect(request.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await failed).toBe(true)
  })

  it("gives the answer 5 s and the time the pictures take at 5 Mbit/s", async () => {
    const { request, failed } = sent()
    request.upload.onload!()
    await vi.advanceTimersByTimeAsync(STILL_MS + 10_000 - 1)
    expect(request.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await failed).toBe(true)
  })
})
