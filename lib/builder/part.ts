// A lesson or checkpoint build (v1.2 T005; decisions D32–D36): it works on a
// copy of the course and its source store, may change only its own files, and
// never retries what it cannot repair.

import { rmSync } from "node:fs"
import { join } from "node:path"

import { visit } from "unist-util-visit"
import { parse } from "yaml"

import { BuiltList } from "@/lib/content/schema"
import { parseMarkdown } from "@/lib/content/render"
import { validateCourse } from "@/lib/content/validate"

import {
  amountProblems,
  filesOfFinding,
  findingProblem,
  type Problem,
} from "./gates"
import type { PartKind } from "./types"
import type { Workspace } from "./workspace"

export interface Part {
  kind: PartKind
  /** A lesson id, or the module id of a checkpoint. */
  id: string
}

/** The course files as they were copied in, which the build may not add to. */
export const SEEDED_PATH = "seeded.json"

const base = (courseId: string) => `courses/${courseId}/`

/** The target's content files. */
export function targetFiles(courseId: string, { kind, id }: Part): string[] {
  const dir = base(courseId)
  return kind === "lesson"
    ? [`${dir}lessons/${id}.yaml`, `${dir}lessons/${id}.md`]
    : [`${dir}checkpoints/${id}.yaml`]
}

export const targetAudit = (courseId: string, { kind, id }: Part) =>
  `${base(courseId)}_audit/${kind}-${id}`

const seeded = (ws: Workspace): Set<string> =>
  new Set(JSON.parse(ws.read(SEEDED_PATH)) as string[])

/** The figures this build added. */
function newAssets(ws: Workspace, courseId: string): string[] {
  const dir = `${base(courseId)}assets/`
  const before = seeded(ws)
  return ws.list().filter((p) => p.startsWith(dir) && !before.has(p))
}

/** Whether Write may write `path`: the target's own files (D33). */
export function partWritable(
  ws: Workspace,
  courseId: string,
  part: Part,
  path: string
): boolean {
  if (targetFiles(courseId, part).includes(path)) return true
  if (part.kind !== "lesson") return false
  const asset = `${base(courseId)}assets/`
  return (
    path === `passages/${part.id}.yaml` ||
    (path.startsWith(asset) &&
      /^[A-Za-z0-9_][A-Za-z0-9._-]*\.svg$/.test(path.slice(asset.length)) &&
      !seeded(ws).has(path))
  )
}

/** The figures a brief uses, as the validator reads them. */
function figures(markdown: string): string[] {
  const out = new Set<string>()
  visit(parseMarkdown(markdown), (node) => {
    if (node.type !== "leafDirective" || node.name !== "figure") return
    const src = node.attributes?.src
    if (src) out.add(src)
  })
  return [...out]
}

/**
 * Lists the target in the copy's `built.json`, with the figures its brief
 * uses now, and drops figures this build added that none uses: only code
 * writes that file, and no fix could remove a stray figure (D33).
 */
export function listTarget(
  ws: Workspace,
  courseId: string,
  part: Part,
  publishedAt: string
): void {
  const path = `${base(courseId)}built.json`
  const { built } = BuiltList.parse(JSON.parse(ws.read(path)))
  const old = built.find((t) => t.kind === part.kind && t.id === part.id)
  const md = `${base(courseId)}lessons/${part.id}.md`
  const assets =
    part.kind === "lesson" && ws.files().has(md) ? figures(ws.read(md)) : []
  const entry = {
    kind: part.kind,
    id: part.id,
    publishedAt: old?.publishedAt ?? publishedAt,
    ...(assets.length ? { assets } : {}),
  }
  ws.write(
    path,
    JSON.stringify(
      { built: [...built.filter((t) => t !== old), entry] },
      null,
      1
    )
  )
  for (const file of newAssets(ws, courseId))
    if (!assets.includes(file.slice(file.lastIndexOf("/") + 1)))
      rmSync(join(ws.root, file))
}

/**
 * Keeps a fix to the target's files. A finding elsewhere is one no attempt
 * can repair (D36).
 */
export function ownProblem(
  problem: Problem,
  courseId: string,
  part: Part
): Problem {
  const own = [
    ...targetFiles(courseId, part),
    `${base(courseId)}assets/`,
  ] as const
  const files = problem.files.filter((f) =>
    own.some((o) => f === o || (o.endsWith("/") && f.startsWith(o)))
  )
  return files.length
    ? { ...problem, files }
    : { ...problem, files: [], final: true }
}

/** The publication checks on the copy, as findings of this build. */
export function partChecks(
  ws: Workspace,
  courseId: string,
  part: Part,
  publish = false
): Problem[] {
  return validateCourse(courseId, { root: ws.root, publish })
    .findings.filter((f) => f.level === "error")
    .map((f) => {
      // An audit finding names no file a fix may change, and Check rewrites
      // the target's evidence on its next attempt.
      const mine = f.file.startsWith(`${targetAudit(courseId, part)}/`)
      const problem = findingProblem(f, courseId)
      return mine
        ? problem
        : ownProblem(
            { ...problem, files: filesOfFinding(f, courseId) },
            courseId,
            part
          )
    })
}

/** The draft gate of a part (the validator, and unescaped amounts). */
export function partGate(
  ws: Workspace,
  courseId: string,
  part: Part,
  publishedAt: string
): Problem[] {
  listTarget(ws, courseId, part, publishedAt)
  const files = new Set(targetFiles(courseId, part))
  return [
    ...partChecks(ws, courseId, part),
    ...amountProblems(ws, courseId).filter((p) =>
      p.files.every((f) => files.has(f))
    ),
  ]
}

/** Every id the built files already use, which a new one may not repeat. */
export function idsInUse(
  ws: Workspace,
  courseId: string,
  part: Part
): string[] {
  const own = new Set(targetFiles(courseId, part))
  const ids = new Set<string>()
  for (const path of ws.list()) {
    if (!path.startsWith(base(courseId)) || own.has(path)) continue
    if (!/\/(lessons|checkpoints)\//.test(path)) continue
    const text = ws.read(path)
    for (const m of text.matchAll(/\{#([a-z0-9-]+)\}/g)) ids.add(m[1])
    if (path.endsWith(".yaml"))
      JSON.stringify(parse(text), (key, value) => {
        if (key === "id" && typeof value === "string") ids.add(value)
        return value
      })
  }
  return [...ids].sort()
}
