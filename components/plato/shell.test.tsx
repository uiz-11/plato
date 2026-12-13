import { PauseIcon, PlayIcon } from "lucide-react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { SidebarProvider } from "@/components/ui/sidebar"
import { CHECKPOINT_STATUS_DOT, LESSON_STATUS_DOT } from "@/lib/engine/labels"

import { BuildEventsProvider } from "./builds/build-events"
import { BuildIndicator, DOT } from "./builds/build-indicator"
import { CourseCard } from "./course-card"
import { CourseRow } from "./course-row"
import { EmptyIllustration } from "./empty-illustration"
import { MasteryMeter } from "./mastery-meter"
import { RequestTile } from "./request-tile"
import { AppSidebar, isActive, PhoneHeader, PhoneTabs } from "./shell-nav"
import { StatusDot } from "./status-dot"
import { StickyNote } from "./sticky-note"

const pathname = vi.hoisted(() => ({ current: "/" }))
vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  unstable_rethrow: vi.fn(),
}))
vi.mock("@/app/actions/requests", () => ({
  buildRequest: vi.fn(),
  pauseAllBuilds: vi.fn(),
  resumeAllBuilds: vi.fn(),
}))

const html = (node: React.ReactNode) => renderToStaticMarkup(node)

describe("isActive", () => {
  it.each([
    ["/", "/", true],
    ["/library", "/", false],
    ["/library", "/library", true],
    ["/courses/mrna/syllabus", "/library", true],
    ["/", "/library", false],
    ["/new", "/new", true],
    ["/newer", "/new", false],
  ])("%s, %s → %s", (path, href, want) => {
    expect(isActive(path, href)).toBe(want)
  })
})

describe("shell nav", () => {
  it("marks the current page in the sidebar", () => {
    pathname.current = "/library"
    const out = html(
      <SidebarProvider>
        <AppSidebar />
      </SidebarProvider>
    )
    expect(out).toContain('aria-label="Main"')
    expect(out.match(/aria-current="page"/g)).toHaveLength(1)
    expect(out).toMatch(
      /href="\/library"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/library"/
    )
    // Today and Library are in the nav; New request is an action after it.
    const nav = out.slice(out.indexOf("<nav"), out.indexOf("</nav>"))
    expect(nav).toContain(">Today<")
    expect(nav).toContain(">Library<")
    expect(nav).not.toContain("New request")
    expect(out).toMatch(/href="\/new"[^>]*>.*New request/)
  })

  it("has two phone tabs and a + for New request", () => {
    pathname.current = "/"
    const tabs = html(<PhoneTabs />)
    expect(tabs.match(/<a /g)).toHaveLength(2)
    expect(tabs).toContain("Today")
    expect(tabs).toContain("Library")
    expect(tabs).not.toContain("New request")
    const header = html(<PhoneHeader />)
    expect(header).toContain('aria-label="New request"')
    expect(header).toContain('href="/new"')
  })

  it("indicates the build at the front of the queue on every shell page (FR-014)", () => {
    pathname.current = "/"
    const b = (id: string, state: "queued" | "building" | "paused") => ({
      id,
      requestId: `r-${id}`,
      request: id,
      state,
      stage: "write" as const,
      pauseReason: state === "paused" ? ("usage_limit" as const) : null,
      notBuiltReason: null,
      courseId: null,
      progress: 0,
      queuePosition: 1,
      createdAt: 0,
      startedAt: 0,
      progressAt: 0,
      finishedAt: null,
      stalled: false,
      pausing: false,
    })
    const sidebar = (builds: ReturnType<typeof b>[]) =>
      html(
        <BuildEventsProvider initial={builds}>
          <SidebarProvider>
            <AppSidebar />
          </SidebarProvider>
        </BuildEventsProvider>
      )
    expect(sidebar([])).not.toContain("build-indicator")
    const out = sidebar([b("b1", "paused"), b("b2", "queued")])
    expect(out).toMatch(/data-slot="build-indicator"[^>]*>/)
    expect(out).toContain('href="/builds/b1"')
    expect(out).toContain("Course paused")
    expect(out).toContain("+1 more")
    const phone = html(
      <BuildEventsProvider initial={[b("b1", "building")]}>
        <BuildIndicator variant="phone" />
      </BuildEventsProvider>
    )
    expect(phone).toContain("Course building")
    // A pause waiting for its running call (v1.4 B2).
    const pausing = html(
      <BuildEventsProvider
        initial={[{ ...b("b1", "building"), pausing: true }]}
      >
        <BuildIndicator variant="phone" />
      </BuildEventsProvider>
    )
    expect(pausing).toContain("Pausing…")
    expect(pausing).not.toContain("Course building")
  })
})

describe("the build line's count and Pause all button (v1.4 B9, B11; D55, D56)", () => {
  beforeEach(() => {
    pathname.current = "/"
  })
  const b = (
    id: string,
    state: "queued" | "building" | "paused",
    pauseReason: "learner" | "usage_limit" | null = null
  ) => ({
    id,
    requestId: `r-${id}`,
    request: id,
    state,
    stage: "write" as const,
    pauseReason,
    notBuiltReason: null,
    courseId: null,
    progress: 0,
    queuePosition: 1,
    createdAt: 0,
    startedAt: 0,
    progressAt: 0,
    finishedAt: null,
    stalled: false,
    pausing: false,
  })
  const line = (
    builds: ReturnType<typeof b>[],
    variant: "sidebar" | "phone" = "phone"
  ) =>
    html(
      <BuildEventsProvider initial={builds}>
        <BuildIndicator variant={variant} />
      </BuildEventsProvider>
    )
  /** The element with `data-slot=<slot>`, from its tag to its end tag. */
  const slot = (out: string, s: string) => {
    const start = out.lastIndexOf("<", out.indexOf(`data-slot="${s}"`))
    const tag = out.slice(start + 1).match(/^\w+/)![0]
    return out.slice(start, out.indexOf(`</${tag}>`, start) + tag.length + 3)
  }

  it("counts every other active build, paused ones included, as +N more", () => {
    const out = line([b("b1", "building"), b("b2", "paused", "learner")])
    expect(out).toContain("+1 more")
    expect(out).not.toContain("queued")
    expect(line([b("b1", "building")])).not.toContain("more")
  })

  it("is ⅱ Pause all builds while any build can be paused, ▷ Resume all builds when all are the learner's", () => {
    const pause = line([
      b("b1", "paused", "usage_limit"),
      b("b2", "paused", "learner"),
    ])
    // What is drawn: ⅱ is lucide's pause icon, ▷ its play icon.
    const drawn = (icon: React.ReactElement) =>
      renderToStaticMarkup(icon).replace(/^<svg[^>]*>|<\/svg>$/g, "")
    expect(pause).toContain('aria-label="Pause all builds"')
    expect(pause).not.toContain("Resume all builds")
    expect(pause).toContain(drawn(<PauseIcon />))
    expect(pause).not.toContain(drawn(<PlayIcon />))
    const resume = line([
      b("b1", "paused", "learner"),
      b("b2", "paused", "learner"),
    ])
    expect(resume).toContain('aria-label="Resume all builds"')
    expect(resume).toContain(drawn(<PlayIcon />))
    expect(resume).not.toContain(drawn(<PauseIcon />))
    // Every build counts, not only the front one: a Pausing… front build
    // with one queued behind it is still ⅱ.
    const front = line([
      { ...b("b1", "building"), pausing: true },
      b("b2", "queued"),
    ])
    expect(front).toContain("Pausing…")
    expect(front).toContain('aria-label="Pause all builds"')
    expect(resume).toContain("Course paused")
    expect(resume).toContain("+1 more")
  })

  it("puts the button beside the link, never inside it", () => {
    for (const variant of ["sidebar", "phone"] as const) {
      const out = line([b("b1", "queued")], variant)
      expect(slot(out, "build-line")).toContain('data-slot="pause-all"')
      expect(slot(out, "build-indicator")).not.toContain("<button")
    }
  })

  it("is 44 px on a phone and 28 px in the desktop sidebar", () => {
    const cls = (out: string) =>
      slot(out, "pause-all")
        .match(/class="([^"]*)"/)![1]
        .split(" ")
    expect(cls(line([b("b1", "queued")], "phone"))).toContain("size-11")
    expect(cls(line([b("b1", "queued")], "phone"))).not.toContain("md:size-7")
    expect(cls(line([b("b1", "queued")], "sidebar"))).toEqual(
      expect.arrayContaining(["size-11", "md:size-7"])
    )
  })
})

describe("BuildIndicator dot (#69)", () => {
  it.each(["building", "queued", "paused"] as const)(
    "draws the %s dot from DOT",
    (state) => {
      pathname.current = "/"
      const build = {
        id: "b1",
        requestId: "r-b1",
        request: "b1",
        state,
        stage: "write" as const,
        pauseReason: state === "paused" ? ("usage_limit" as const) : null,
        notBuiltReason: null,
        courseId: null,
        progress: 0,
        queuePosition: 1,
        createdAt: 0,
        startedAt: 0,
        progressAt: 0,
        finishedAt: null,
        stalled: false,
        pausing: false,
      }
      const out = html(
        <BuildEventsProvider initial={[build]}>
          <BuildIndicator variant="phone" />
        </BuildEventsProvider>
      )
      const dot = out.match(
        /<span aria-hidden="true" data-state="(\w+)" class="([^"]*)"/
      )
      expect(dot?.[1]).toBe(state)
      expect(dot?.[2].split(" ")).toEqual(
        expect.arrayContaining(DOT[state].split(" "))
      )
    }
  )
})

describe("StatusDot", () => {
  it("draws a distinct shape for every lesson and checkpoint status", () => {
    const shapes = new Set([
      ...Object.values(LESSON_STATUS_DOT),
      ...Object.values(CHECKPOINT_STATUS_DOT),
    ])
    expect(shapes).toEqual(
      new Set(["full", "half", "empty", "dashed", "square"])
    )
  })

  it("keeps the status text beside a decorative dot", () => {
    const out = html(
      <StatusDot shape="half">In progress · at Recall</StatusDot>
    )
    expect(out).toContain('aria-hidden="true"')
    expect(out).toContain('data-shape="half"')
    expect(out).toContain("In progress · at Recall")
  })
})

describe("MasteryMeter", () => {
  it.each([
    ["not_yet_reviewed", 0, "Not yet reviewed"],
    ["shaky", 1, "Shaky"],
    ["good", 3, "Good"],
    ["strong", 4, "Strong"],
  ] as const)("%s", (mastery, filled, word) => {
    const out = html(<MasteryMeter mastery={mastery} />)
    expect(out).toContain(`data-filled="${filled}"`)
    expect(out).toContain(`>${word}<`)
  })
})

describe("course and request shapes", () => {
  it("links course rows and cards to the course page", () => {
    const row = html(
      <CourseRow courseId="mrna" title="mRNA" meta="2 of 12 completed" />
    )
    expect(row).toContain('href="/courses/mrna"')
    const card = html(
      <CourseCard
        courseId="mrna"
        title="mRNA"
        coverLabel="mRNA"
        meta="2 of 12 completed"
      />
    )
    expect(card).toContain('href="/courses/mrna"')
    expect(card).toContain("2 of 12 completed")
    expect(card).not.toContain("progressbar")
  })

  it("draws a decorative progress bar when given progress", () => {
    const row = html(
      <CourseRow
        courseId="mrna"
        title="mRNA"
        meta="2 of 12 completed"
        progress={{ completed: 2, total: 12 }}
      />
    )
    expect(row).toMatch(/aria-hidden="true" data-slot="course-progress"/)
    expect(row).toContain('aria-valuenow="17"')
  })

  it("renders requests as dashed tiles, with Build course on a Not started one", () => {
    const requested = html(
      <RequestTile
        request={{
          id: "r1",
          text: "Climate tipping points",
          status: "not_started",
          reservedByOperator: false,
        }}
      />
    )
    expect(requested).toContain("border-dashed")
    expect(requested).not.toContain("<a ")
    // ⋯ holds Build course (WF-C1).
    expect(requested).toContain('aria-label="Request actions"')
    expect(requested).toContain(">Not started<")
    expect(requested).not.toContain("With the operator")
    const reserved = html(
      <RequestTile
        request={{
          id: "r1",
          text: "Rust ownership",
          status: "not_started",
          reservedByOperator: true,
        }}
      />
    )
    expect(reserved).toContain("With the operator")
    const notBuilt = html(
      <RequestTile
        request={{
          id: "r2",
          text: "Fix my Wi-Fi",
          status: "not_built",
          reason: "A support request, not a topic to learn",
        }}
      />
    )
    expect(notBuilt).toContain(">Not built<")
    expect(notBuilt).toContain("A support request, not a topic to learn")
    // From the operator's not-built list: no build page to open.
    expect(notBuilt).not.toContain("<a ")
    expect(notBuilt).not.toContain("<button")
  })

  it("opens the build page of an active or failed build", () => {
    for (const [build, word] of [
      ["queued", "Queued"],
      ["building", "Building"],
      ["paused", "Paused"],
    ] as const) {
      const out = html(
        <RequestTile
          request={{
            id: "r3",
            text: "Tides",
            buildId: "b3",
            status: "building",
            build,
          }}
        />
      )
      expect(out).toContain(`>${word}<`)
      expect(out).toMatch(/^<a [^>]*href="\/builds\/b3"/)
    }
    expect(
      html(
        <RequestTile
          request={{
            id: "r4",
            text: "Rome",
            buildId: "b4",
            status: "not_built",
            reason: "Too broad",
          }}
        />
      )
    ).toContain('href="/builds/b4"')
  })
})

describe("StickyNote and EmptyIllustration", () => {
  it("labels a note with its lesson and can render as a button", () => {
    expect(
      html(<StickyNote label="Lesson 3">No, it can&apos;t.</StickyNote>)
    ).toMatch(/^<div[^>]*>.*No, it can.*Lesson 3/)
    const add = html(<StickyNote variant="add">+ Add note</StickyNote>)
    expect(add).toContain("border-dashed")
    expect(add).toContain("+ Add note")
    expect(
      html(
        <StickyNote label="Lesson 3" render={<button type="button" />}>
          x
        </StickyNote>
      )
    ).toMatch(/^<button type="button"/)
  })

  it("hides the illustration from assistive tech", async () => {
    const { SparklesIcon } = await import("lucide-react")
    expect(html(<EmptyIllustration icon={SparklesIcon} />)).toMatch(
      /^<span aria-hidden="true"/
    )
  })
})
