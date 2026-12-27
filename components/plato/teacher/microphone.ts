// The sound of the microphone, as the speech program takes it (v3.1 D20, D42):
// 16 kHz, one channel, signed 16 bits.

export const RATE = 16_000

export interface Microphone {
  /** `onTaken`: a call or another app took the microphone away. */
  start: (onSound: (sound: Int16Array) => void, onTaken: () => void) => void
  close: () => void
}

const TAKE = `registerProcessor("take", class extends AudioWorkletProcessor {
  process([input]) {
    if (input[0]) this.port.postMessage(input[0].slice())
    return true
  }
})`

const toInt16 = (sound: Float32Array) =>
  Int16Array.from(sound, (x) => Math.max(-1, Math.min(1, x)) * 32767)

/** Asks for the microphone. Rejects with the browser's own error. */
export async function openMicrophone(): Promise<Microphone> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  let context: AudioContext | null = null
  const close = () => {
    for (const track of stream.getTracks()) track.stop()
    if (context && context.state !== "closed") void context.close()
  }
  let ready = false
  try {
    context = new AudioContext({ sampleRate: RATE })
    const code = URL.createObjectURL(
      new Blob([TAKE], { type: "text/javascript" })
    )
    await context.audioWorklet
      .addModule(code)
      .finally(() => URL.revokeObjectURL(code))
    const take = new AudioWorkletNode(context, "take", {
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: "explicit",
    })
    const source = context.createMediaStreamSource(stream)
    await context.resume()
    ready = true
    return {
      start(onSound, onTaken) {
        take.port.onmessage = (e: MessageEvent<Float32Array>) =>
          onSound(toInt16(e.data))
        for (const track of stream.getAudioTracks()) {
          track.addEventListener("mute", onTaken)
          track.addEventListener("ended", onTaken)
        }
        source.connect(take)
      },
      close,
    }
  } finally {
    if (!ready) close()
  }
}
