import { randomUUID } from "node:crypto"

import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { enqueueBuild } from "@/lib/builds/queue"
import type { LoadedCourse } from "@/lib/content/load"
import { build, courseRequest, lessonProgress } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"

import { courseDeletion } from "./delete-view"

// Which courses offer Delete course… and what its dialog counts (v1.4 D49,
// D50). The other lines' rows are checked end to end in e2e/delete-ui.spec.ts.

let t: ReturnType<typeof createTestDb>
beforeEach(() => {
  t = createTestDb()
})
afterEach(() => t.close())

function request(): string {
  const id = randomUUID()
  t.db.insert(courseRequest).values({ id, text: "x", createdAt: 1 }).run()
  return id
}

function course(
  over: Partial<Pick<LoadedCourse, "origin" | "published">> & {
    requestId?: string
  } = {}
): Pick<LoadedCourse, "id" | "origin" | "lessonCount" | "published"> {
  const requestId = over.requestId ?? request()
  return {
    id: "tides-1abc",
    origin: over.origin ?? "built",
    lessonCount: 4,
    published:
      over.published === undefined
        ? ({ id: "tides-1abc", requestId } as LoadedCourse["published"])
        : over.published,
  }
}

describe("courseDeletion (D49)", () => {
  it("is offered for a course the app built, counting nothing yet", () => {
    const c = course()
    expect(courseDeletion(t.db, c)).toEqual({
      requestId: c.published!.requestId,
      lessons: 4,
      completed: 0,
      answered: false,
      notes: 0,
      concepts: 0,
      building: false,
    })
  })

  it("is not offered for a deployed course", () => {
    expect(courseDeletion(t.db, course({ origin: "deployed" }))).toBeNull()
  })

  it("is not offered for a course with no request, nor one whose request is gone", () => {
    expect(
      courseDeletion(t.db, course({ published: null as never }))
    ).toBeNull()
    expect(
      courseDeletion(t.db, course({ requestId: "no-such-request" }))
    ).toBeNull()
  })

  it("is not offered while the operator holds the request", () => {
    const requestId = request()
    t.db
      .update(courseRequest)
      .set({ operatorReservedAt: 5 })
      .where(eq(courseRequest.id, requestId))
      .run()
    expect(courseDeletion(t.db, course({ requestId }))).toBeNull()
  })

  it("counts completed lessons only, and says a build of the course is active", () => {
    const c = course()
    t.db
      .insert(lessonProgress)
      .values([
        {
          courseId: c.id,
          lessonId: "l1",
          position: { step: "done" },
          completedAt: 10,
          completedDay: "2026-12-01",
          updatedAt: 10,
        },
        // Opened and not finished: not "completed" (C2's progress line).
        {
          courseId: c.id,
          lessonId: "l2",
          position: { step: "read" },
          completedAt: null,
          completedDay: null,
          updatedAt: 20,
        },
      ])
      .run()
    const b = enqueueBuild(
      t.db,
      { requestId: c.published!.requestId!, registrationId: null as never },
      1
    )
    t.db.update(build).set({ courseId: c.id }).where(eq(build.id, b)).run()
    const d = courseDeletion(t.db, c)
    expect(d?.completed).toBe(1)
    expect(d?.building).toBe(true)
  })
})
