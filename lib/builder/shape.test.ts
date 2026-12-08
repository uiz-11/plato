import { describe, expect, it } from "vitest"
import { parse } from "yaml"
import { z } from "zod"

import { Course, Lesson } from "@/lib/content/schema"

import * as P from "./prompts"
import { COURSE_SHAPE, EXAMPLE_COURSE, EXAMPLE_LESSON } from "./shape"

// The shape the prompts show (tasks T015; decision D21).

/** The two example files as the prompt writes them. */
function shown() {
  const [, rest] = COURSE_SHAPE.split("\ncourse.yaml:\n")
  const [course, after] = rest.split(
    "\nlessons/<lesson-id>.yaml, one exercise of each type:\n"
  )
  const [lesson] = after.split("\nOptional keys:")
  return { course: parse(course), lesson: parse(lesson) }
}

interface Node {
  properties?: Record<string, Node>
  items?: Node
  anyOf?: Node[]
  oneOf?: Node[]
}

/** Every key the schema allows, as `a[].b`. */
function schemaKeys(n: Node, path = "", out = new Set<string>()) {
  for (const [key, v] of Object.entries(n.properties ?? {})) {
    const at = path ? `${path}.${key}` : key
    out.add(at)
    schemaKeys(v, at, out)
  }
  if (n.items) schemaKeys(n.items, `${path}[]`, out)
  for (const v of [...(n.anyOf ?? []), ...(n.oneOf ?? [])])
    schemaKeys(v, path, out)
  return out
}

function usedKeys(v: unknown, path = "", out = new Set<string>()) {
  if (Array.isArray(v)) for (const i of v) usedKeys(i, `${path}[]`, out)
  else if (v && typeof v === "object")
    for (const [key, child] of Object.entries(v)) {
      const at = path ? `${path}.${key}` : key
      out.add(at)
      usedKeys(child, at, out)
    }
  return out
}

describe("the shown course shape", () => {
  it("parses against the schema, with every exercise type", () => {
    const { course, lesson } = shown()
    expect(Course.parse(course)).toEqual(Course.parse(EXAMPLE_COURSE))
    expect(Lesson.parse(lesson)).toEqual(Lesson.parse(EXAMPLE_LESSON))
    expect(Lesson.parse(lesson).exercises.map((e) => e.type)).toEqual(
      Lesson.shape.exercises.element.options.map(
        (o) => o.shape.type.values.values().next().value
      )
    )
  })

  it("has every key the schema allows, but the one code sets", () => {
    for (const [schema, example] of [
      [Course, EXAMPLE_COURSE],
      [Lesson, EXAMPLE_LESSON],
    ] as const) {
      const allowed = schemaKeys(
        z.toJSONSchema(schema, {
          io: "input",
          unrepresentable: "any",
        }) as Node
      )
      allowed.delete("exercises[].unresolved")
      expect([...usedKeys(example)].sort()).toEqual([...allowed].sort())
    }
  })

  it("is in both prompts", () => {
    expect(P.WRITE).toContain(COURSE_SHAPE)
    expect(P.FIX).toContain(COURSE_SHAPE)
  })
})
