// Amounts in plain-text fields (tasks T015, decision D22). Plain text is shown
// as written, so `\$` there is always wrong and has one fix: code makes it.

import { join } from "node:path"

import { isScalar, parseDocument, Scalar } from "yaml"
import type { z } from "zod"

import { ContentError, parseContentFile } from "@/lib/content/load"
import { CheckpointFile, Course, Lesson } from "@/lib/content/schema"
import {
  coursePlainFields,
  exercisePlainFields,
  lessonPlainFields,
} from "@/lib/content/validate"

import type { Workspace } from "./workspace"

/** A backslash before a dollar, as each YAML style writes it. */
const ESCAPE = /(?<!\\)\\(?=\$)/g
const DOUBLE_QUOTED_ESCAPE = /(?<!\\)\\\\(?=\$)/g

/**
 * Removes the backslash of `\$` in the course's plain-text fields, source
 * fields aside, touching nothing else. A file that does not match the schema
 * is left for the gate. Returns how many it removed.
 */
export function unescapePlainText(ws: Workspace, courseId: string): number {
  const base = `courses/${courseId}/`
  let removed = 0
  const fix = <S extends z.ZodType>(
    schema: S,
    file: string,
    fields: (value: z.infer<S>) => { path: (string | number)[] }[]
  ) => {
    let value: z.infer<S>
    try {
      value = parseContentFile(schema, ws.root, join(ws.root, file), "yaml")
    } catch (error) {
      if (error instanceof ContentError) return
      throw error
    }
    const source = ws.read(file)
    const doc = parseDocument(source)
    const edits: { start: number; end: number; text: string }[] = []
    for (const { path } of fields(value)) {
      if (path[0] === "sources") continue
      const node = doc.getIn(path, true)
      if (!isScalar(node) || !node.range) continue
      const [start, end] = node.range
      const before = source.slice(start, end)
      const text = before.replace(
        node.type === Scalar.QUOTE_DOUBLE ? DOUBLE_QUOTED_ESCAPE : ESCAPE,
        () => {
          removed++
          return ""
        }
      )
      if (text !== before) edits.push({ start, end, text })
    }
    if (!edits.length) return
    ws.write(
      file,
      edits
        .sort((a, b) => b.start - a.start)
        .reduce((s, e) => s.slice(0, e.start) + e.text + s.slice(e.end), source)
    )
  }
  for (const file of ws.list()) {
    if (!file.startsWith(base)) continue
    const name = file.slice(base.length)
    if (/^lessons\/[^/]+\.yaml$/.test(name))
      fix(Lesson, file, (l) => lessonPlainFields(l, file))
    else if (/^checkpoints\/[^/]+\.yaml$/.test(name))
      fix(CheckpointFile, file, (c) =>
        c.exercises.flatMap((e, i) =>
          exercisePlainFields(e, file, ["exercises", i])
        )
      )
    else if (name === "course.yaml")
      fix(Course, file, (c) => coursePlainFields(c, file))
  }
  return removed
}
