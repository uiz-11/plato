import "katex/dist/katex.min.css"

import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { ChatPage } from "@/components/plato/teacher/chat-page"
import { getChatPage } from "@/lib/dal/chat-page"
import { testHooksEnabled } from "@/lib/test-hooks"
import { words } from "@/lib/words"
import { getLanguage } from "@/lib/words/saved"

// A subject's chat (v3 plan: The chat page). Until the switch-over it is not
// there without the test hooks (D45).
export const dynamic = "force-dynamic"

export async function generateMetadata(
  props: PageProps<"/chat/[id]">
): Promise<Metadata> {
  if (!testHooksEnabled()) return {}
  const { id } = await props.params
  const data = await getChatPage(id)
  if (!data) return {}
  const w = words(getLanguage())
  const name = data.state.subjectName ?? w["lesson.newSubject"]
  return { title: { absolute: w["tabTitle.subject"](name) } }
}

export default async function Page(props: PageProps<"/chat/[id]">) {
  if (!testHooksEnabled()) notFound()
  const { id } = await props.params
  const data = await getChatPage(id)
  if (!data) notFound()
  return <ChatPage chatId={id} {...data} />
}
