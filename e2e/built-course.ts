import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

import { parse, stringify } from "yaml"

import { LESSONS, PARTIAL_ID, partialRoot } from "../test/partial"

// A course published in the app for a request: the partial fixture course,
// renamed, with Lesson 1 built (v1.4 T011, T012).

const BUILT = `${process.env.PLATO_E2E_DB_PATH}.built`
const [L1] = LESSONS

/** The fields of `course.yaml` that a spec changes. */
type Course = {
  outOfScope: string
  policyNote?: string
  lessonOutlines: { title: string }[]
}

/**
 * Publishes `courseId` for `requestId`, replacing the built manifest. `edit`
 * changes the course; `corrections` is its `corrections.yaml`.
 */
export function publishBuiltCourse(
  courseId: string,
  requestId: string,
  {
    edit,
    corrections,
  }: { edit?: (course: Course) => void; corrections?: string } = {}
) {
  const root = partialRoot([L1])
  try {
    const from = join(root, "courses", PARTIAL_ID)
    const to = join(BUILT, "courses", courseId)
    const file = join(from, "course.yaml")
    const course = parse(readFileSync(file, "utf8")) as Course
    edit?.(course)
    writeFileSync(file, stringify({ ...course, id: courseId }))
    mkdirSync(to, { recursive: true })
    for (const name of ["course.yaml", "lessons", "assets", "_audit"])
      if (existsSync(join(from, name)))
        cpSync(join(from, name), join(to, name), { recursive: true })
    cpSync(join(from, "built.json"), join(to, "built.json"))
    rmSync(join(to, "corrections.yaml"), { force: true })
    if (corrections) writeFileSync(join(to, "corrections.yaml"), corrections)
    writeFileSync(
      join(BUILT, "published.json"),
      JSON.stringify({
        courses: [
          { id: courseId, publishedAt: "2026-12-01T00:00:00Z", requestId },
        ],
      })
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
