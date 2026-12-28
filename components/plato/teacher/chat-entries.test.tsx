import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { ChatEntries } from "./chat-entries"
import { dateIn, type ChatEntry } from "./chat-view"

vi.mock("./chat-view", async (original) => {
  const real = await original<typeof import("./chat-view")>()
  return { ...real, dateIn: vi.fn(real.dateIn) }
})

const said = (id: number, at: string): ChatEntry => ({
  id,
  turnId: `t${id}`,
  who: "learner",
  kind: "message",
  clientId: null,
  text: `m${id}`,
  at: Date.parse(at),
})

/** What stands above the words, in order: each date and each time. */
const shown = (entries: ChatEntry[], zone = "UTC") =>
  [
    ...renderToStaticMarkup(
      <ChatEntries
        chatId="c"
        entries={entries}
        zone={zone}
        now={Date.parse("2026-03-09T12:00:00Z")}
        cut={false}
        canPress
        pressing={null}
        onPress={() => {}}
      />
    ).matchAll(/data-slot="chat-day"[^>]*>([^<]*)<|<small[^>]*>([^<]*)</g),
  ].map((m) => (m[1] ?? m[2]).replace(/\s/g, " "))

const NEWER = [said(3, "2026-03-08T09:00:00Z"), said(4, "2026-03-09T08:00:00Z")]
const EARLIER = [
  said(1, "2026-03-07T22:00:00Z"),
  said(2, "2026-03-08T07:00:00Z"),
]

describe("the dates of a chat", () => {
  it("stay right when earlier messages come in above", () => {
    expect(shown(NEWER)).toEqual([
      "Yesterday",
      "You 09:00",
      "Today",
      "You 08:00",
    ])
    // The first one here has one of its own day before it now.
    expect(shown([...EARLIER, ...NEWER])).toEqual([
      "Mar 7",
      "You 22:00",
      "Yesterday",
      "You 07:00",
      "You 09:00",
      "Today",
      "You 08:00",
    ])
  })

  it("are not worked out again for a message already there", () => {
    const newer = NEWER.map((e) => ({ ...e }))
    const earlier = EARLIER.map((e) => ({ ...e }))
    shown(newer)
    vi.mocked(dateIn).mockClear()
    shown([...earlier, ...newer])
    const asked = vi.mocked(dateIn).mock.calls.map(([at]) => at)
    expect(asked).toContain(earlier[1].at)
    // The last one starts a day, so its words are asked for; the others not.
    expect(asked).not.toContain(newer[0].at)
  })

  it("follow the zone", () => {
    // One day in UTC, two in Auckland.
    const pair = [
      said(5, "2026-03-08T09:00:00Z"),
      said(6, "2026-03-08T12:00:00Z"),
    ]
    expect(shown(pair)).toEqual(["Yesterday", "You 09:00", "You 12:00"])
    expect(shown(pair, "Pacific/Auckland")).toEqual([
      "Mar 8",
      "You 22:00",
      "Yesterday",
      "You 01:00",
    ])
  })
})
