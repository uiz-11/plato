// The system prompt of a call (v3 plan: A call, The prompt; D8).

import { readFileSync } from "node:fs"
import { join } from "node:path"

import { readMemory, RULES_FILE } from "./memory-files"

/** The names Claude Code gives its agents; also keeps the name inside its folders. */
export const TEACHER_NAME = /^[a-z0-9_-]+$/

/** What the teacher knows about the learner; the teacher makes it. */
const LEARNER_FILE = "learner.md"

export interface Profile {
  prompt: string
  model: string
  effort?: string
}

/** The teacher's classroom folder, which is its memory in Plato. */
export const classroom = (home: string, teacher: string) =>
  join(home, ".claude", "agent-memory", teacher, "classroom")

/** Null when nothing is to be started: no name, profile, model or rules. */
export function readProfile(
  home: string,
  teacher: string | undefined
): Profile | null {
  if (!teacher || !TEACHER_NAME.test(teacher)) return null
  const folder = classroom(home, teacher)
  try {
    const file = readFileSync(
      join(home, ".claude", "agents", `${teacher}.md`),
      "utf8"
    )
    const parts = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(file)
    if (!parts) return null
    const header = (key: string) =>
      new RegExp(`^${key}:[ \\t]*["']?([^"'\\s#]+)`, "m").exec(parts[1])?.[1]
    const model = header("model")
    if (!model) return null
    const prompt = [parts[2].trim(), readMemory(folder, RULES_FILE).trim()]
    try {
      const learner = readMemory(folder, LEARNER_FILE).trim()
      prompt.push(`# What you know about the learner (learner.md)`, learner)
    } catch {
      // Not made yet, or not a file of the folder: nothing is told.
    }
    return {
      prompt: prompt.join("\n\n") + "\n",
      model,
      effort: header("effort"),
    }
  } catch {
    return null
  }
}
