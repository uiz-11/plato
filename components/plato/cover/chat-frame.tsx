"use client"

// The chat's frame: its header and its box, with what this device keeps for
// the box. Nothing in the box works before the messages are there (D60).

import { useMemo, useSyncExternalStore } from "react"

import {
  AddPictures,
  BoxPictures,
} from "@/components/plato/teacher/box-pictures"
import { ChatBox } from "@/components/plato/teacher/chat-box"
import {
  CHAT_BAR,
  ChatHeader,
  MenuLook,
} from "@/components/plato/teacher/chat-header"
import { useBoxPictures } from "@/components/plato/teacher/use-box-pictures"
import { useWords } from "@/components/plato/words"
import { draftStore } from "@/lib/chat/draft-store"

import type { Phase } from "./cover"

const none = () => {}

export function ChatFrame({
  chatId,
  name,
  phase,
}: {
  chatId: string
  name: string | null
  phase: Phase
}) {
  const w = useWords()
  const store = useMemo(() => draftStore(chatId), [chatId])
  const draft = useSyncExternalStore(store.subscribe, store.get, () => "")
  const { pictures } = useBoxPictures(chatId)
  const late = phase === "late"
  return (
    <div className="flex h-svh flex-col overflow-hidden">
      <ChatHeader name={name ?? w["lesson.newSubject"]} menu={<MenuLook />} />
      <div className="min-h-0 flex-1">
        {phase === "loading" && (
          // 20 below the header (wireframes C).
          <p
            role="status"
            data-slot="cover-wait"
            className="mt-5 text-center text-xs text-muted-foreground"
          >
            {w["names.loading"]}
          </p>
        )}
      </div>
      <div data-slot="chat-bar" className={CHAT_BAR}>
        {late && (
          <p
            role="status"
            data-slot="cover-late"
            className="mb-2 pl-1 text-xs leading-[18px]"
          >
            {w["phone.cantReachPlato"]}
          </p>
        )}
        <ChatBox
          add={<AddPictures onAdd={none} still />}
          pictures={
            pictures.length > 0 && (
              <BoxPictures pictures={pictures} onRemove={none} />
            )
          }
          still
          shut={late}
          waits
          onPaste={none}
          voice={{ phase: "off", seconds: 0, silent: false }}
          voiceOff={late}
          onVoice={none}
          spoken={0}
          onWord={none}
          draft={draft}
          stops={false}
          off={late}
          onChange={none}
          onSend={none}
          onStop={none}
        />
      </div>
    </div>
  )
}
