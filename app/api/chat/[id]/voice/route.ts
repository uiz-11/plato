import { entryKind } from "@/lib/chat/options"
import { getDb } from "@/lib/db/client"
import { speechReady } from "@/lib/speech/program"
import { giveUp, hearPart, MAX_PART } from "@/lib/speech/recordings"
import { pickWords } from "@/lib/speech/words"
import { chatOf } from "@/lib/teacher/actions"
import { entriesOf } from "@/lib/teacher/chat"
import { bytesOf, closed, reply } from "@/lib/teacher/gate"
import { signal } from "@/lib/teacher/presence"

// Voice input (v3.1 D20 to D23): a recording comes in parts, and the answer to
// the last one is its text.

type Context = { params: Promise<{ id: string }> }

const RECORDING = /^[A-Za-z0-9-]{8,64}$/

const noChat = () => reply({ error: "No such chat" }, 404)
const noRecording = () => reply({ error: "No such recording" }, 404)

/** The chat's words, picked when a recording starts. */
const wordsOf = (chat: string) =>
  pickWords(
    entriesOf(getDb(), chat)
      .filter((e) => ["text", "question"].includes(entryKind(e)))
      .map((e) => ({
        who: e.who,
        text: (JSON.parse(e.body) as { text?: string }).text ?? "",
      }))
  )

export async function GET(_: Request, { params }: Context) {
  const no = await closed()
  if (no) return no
  const { id } = await params
  const db = getDb()
  if (!chatOf(db, id)) return noChat()
  // The tap that starts listening counts as being there.
  signal(db, id, Date.now())
  return reply({ ready: speechReady() })
}

export async function POST(request: Request, { params }: Context) {
  const no = await closed()
  if (no) return no
  const { id } = await params
  const query = new URL(request.url).searchParams
  const recording = query.get("recording") ?? ""
  const number = query.get("part") ?? ""
  const sound = await bytesOf(request, MAX_PART)
  // Nothing awaits from here to the program's start, so none starts for a chat
  // that is gone.
  if (!chatOf(getDb(), id)) return noChat()
  if (!RECORDING.test(recording) || !/^\d{1,6}$/.test(number) || !sound)
    return reply({ error: "Bad part" }, 400)
  const answer = await hearPart({
    chat: id,
    id: recording,
    number: Number(number),
    last: query.get("last") === "1",
    sound,
    words: () => wordsOf(id),
  })
  // The subject may have been deleted while the text was made.
  if (!chatOf(getDb(), id)) return noChat()
  return answer ? reply(answer) : noRecording()
}

export async function DELETE(request: Request, { params }: Context) {
  const no = await closed()
  if (no) return no
  const { id } = await params
  const recording = new URL(request.url).searchParams.get("recording") ?? ""
  if (RECORDING.test(recording)) giveUp(id, recording)
  return reply({ state: "ended" })
}
