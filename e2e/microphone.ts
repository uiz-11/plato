import type { Page } from "@playwright/test"

// The microphone in tests (v3.1 D40): the page's `getUserMedia` gives a stream
// of the test's own, so no test opens a real one. Plato's code knows nothing
// of it.

export type Allows =
  | "yes"
  /** The browser's error by name, such as `NotAllowedError`. */
  | { error: string }
  /** It asks, until `answerMicrophone`. */
  | "asks"

interface Fake {
  allows: Allows
  asked: number
  answer: () => void
  tracks: MediaStreamTrack[]
  play: (hz: number, seconds: number) => Promise<void>
}
declare global {
  interface Window {
    __microphone: Fake
  }
}

/** Before the page loads. */
export async function fakeMicrophone(page: Page, allows: Allows = "yes") {
  await page.addInitScript((allows) => {
    let context: AudioContext
    let out: MediaStreamAudioDestinationNode
    const fake: Fake = {
      allows: allows as Allows,
      asked: 0,
      answer: () => {},
      tracks: [],
      play: (hz, seconds) =>
        new Promise((ended) => {
          const tone = context.createOscillator()
          tone.frequency.value = hz
          const half = context.createGain()
          half.gain.value = 0.5
          tone.connect(half).connect(out)
          tone.onended = () => ended()
          tone.start()
          tone.stop(context.currentTime + seconds)
        }),
    }
    window.__microphone = fake
    const getUserMedia = async () => {
      fake.asked++
      if (fake.allows === "asks")
        await new Promise<void>((ok) => (fake.answer = ok))
      else if (fake.allows !== "yes")
        throw new DOMException("", fake.allows.error)
      context = new AudioContext()
      await context.resume()
      out = context.createMediaStreamDestination()
      out.channelCount = 1
      fake.tracks.push(...out.stream.getTracks())
      return out.stream
    }
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia },
      configurable: true,
    })
  }, allows)
}

/** Plays a tone into the microphone and waits for its end. */
export const playTone = (page: Page, hz: number, seconds: number) =>
  page.evaluate(([hz, s]) => window.__microphone.play(hz, s), [hz, seconds])

/** Takes the microphone away, as a call does. */
export const takeMicrophone = (page: Page) =>
  page.evaluate(() =>
    window.__microphone.tracks.at(-1)!.dispatchEvent(new Event("mute"))
  )

/** The learner presses Allow. */
export const answerMicrophone = (page: Page) =>
  page.evaluate(() => window.__microphone.answer())

/** Whether any microphone is still open. */
export const microphoneOpen = (page: Page) =>
  page.evaluate(() =>
    window.__microphone.tracks.some((t) => t.readyState === "live")
  )
