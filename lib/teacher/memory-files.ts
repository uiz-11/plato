// The teacher's memory files (v3 plan: The teacher's memory; D32 to D34).
// Every path a tool gives is relative to one folder and stays in it. Nothing
// here waits, so two answers in one process cannot come between a read and
// the write that follows it.

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Stats,
} from "node:fs"
import { dirname, isAbsolute, join } from "node:path"

/** The largest file, in bytes. */
export const MAX_FILE = 200_000
/** The rules of the lessons: the teacher reads them and never writes them. */
export const RULES_FILE = "lesson-rules.md"
/** How old a temporary file is before a start removes it (D34). */
const LEFT_OVER_MS = 60_000
const TEMPORARY = /^\.plato-.*\.tmp$/

/** Its message is what the teacher reads (D31). */
export class MemoryError extends Error {
  override name = "MemoryError"
}

const no = (words: string): never => {
  throw new MemoryError(words)
}

const NOT_YOURS =
  "That is not a file of your memory. Use a path such as subjects/…/outline.md."
const NO_FILE =
  "There is no file with that name. memory_list shows what there is."
const TOO_LONG = "The file would be too long. Start another one."

function look(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null
    // Such as a name longer than the disk allows.
    return no(NOT_YOURS)
  }
}

/**
 * The full path of a file named by a tool. Every part on the way is looked
 * at, and a link is refused wherever it points.
 */
function locate(
  root: string,
  name: string
): { path: string; at: Stats | null } {
  if (!name || /[\0\\]/.test(name) || isAbsolute(name)) no(NOT_YOURS)
  const parts = name.normalize("NFC").split("/")
  if (parts.some((p) => p === "" || p.startsWith("."))) no(NOT_YOURS)
  if (!name.endsWith(".md")) no("Memory files end in .md.")
  let path = realpathSync(root)
  let at: Stats | null = null
  for (const [i, part] of parts.entries()) {
    path = join(path, part)
    at = look(path)
    if (!at) {
      path = join(path, ...parts.slice(i + 1))
      break
    }
    const last = i === parts.length - 1
    if (last ? !at.isFile() || at.nlink > 1 : !at.isDirectory()) no(NOT_YOURS)
  }
  return { path, at }
}

/**
 * The Mac's disk takes `Lesson-Rules.md` for the same file, so a file that is
 * there is compared as a file, and only one that is not by its name.
 */
function isRules(root: string, name: string, at: Stats | null): boolean {
  const rules = at && look(join(realpathSync(root), RULES_FILE))
  if (rules) return rules.ino === at.ino && rules.dev === at.dev
  return name.normalize("NFC").toUpperCase().toLowerCase() === RULES_FILE
}

function readAt(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const s = fstatSync(fd)
    if (!s.isFile() || s.nlink > 1) no(NOT_YOURS)
    return readFileSync(fd, "utf8")
  } finally {
    closeSync(fd)
  }
}

/** Writes beside the file and renames, so a kill leaves the old or the new. */
function put(path: string, text: string, unchanged: () => boolean) {
  const temporary = join(
    dirname(path),
    `.plato-${process.pid}-${crypto.randomUUID()}.tmp`
  )
  try {
    writeFileSync(temporary, text, { flag: "wx", mode: 0o600 })
    if (!unchanged()) no("The file has just changed. Read it again.")
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

const fits = (text: string) => {
  if (Buffer.byteLength(text) > MAX_FILE) no(TOO_LONG)
}

export function readMemory(root: string, name: string): string {
  const { path, at } = locate(root, name)
  if (!at) no(NO_FILE)
  return readAt(path)
}

/**
 * The file's text, or null when it is not there. All else that keeps it from
 * being read throws: a link, a folder of its name, no permission (v3.3 D7).
 */
export function readIfThere(root: string, name: string): string | null {
  const { path, at } = locate(root, name)
  return at ? readAt(path) : null
}

/** Makes a new file, with the folders on its way. It never replaces one. */
export function writeMemory(root: string, name: string, text: string): void {
  const { path, at } = locate(root, name)
  if (isRules(root, name, at)) no("This file can only be read.")
  if (at) no("That file exists. Change it with memory_edit.")
  fits(text)
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  put(path, text, () => look(path) === null)
}

/**
 * With `old`, replaces those words, which are in the file exactly once.
 * Without it, adds the text at the end, on a line of its own.
 */
export function editMemory(
  root: string,
  name: string,
  edit: { old?: string; text: string }
): void {
  const { path, at } = locate(root, name)
  if (!at) no(NO_FILE)
  if (isRules(root, name, at)) no("This file can only be read.")
  const was = readAt(path)
  let now: string
  if (edit.old === undefined) {
    if (!edit.text) no("Give the text to add, or the old words to change.")
    now = was + (was && !was.endsWith("\n") ? "\n" : "") + edit.text
  } else {
    if (!edit.old)
      no("old is empty. Leave it out to add the text at the end of the file.")
    const found = was.split(edit.old).length - 1
    if (found === 0)
      no("Those words are not in the file. It may have changed: read it again.")
    if (found > 1)
      no(
        `Those words are in the file ${found} times. Give more of the text around them.`
      )
    const from = was.indexOf(edit.old)
    now = was.slice(0, from) + edit.text + was.slice(from + edit.old.length)
  }
  fits(now)
  put(path, now, () => look(path) !== null && readAt(path) === was)
}

function walk(root: string, see: (name: string, path: string) => void): void {
  const into = (folder: string, before: string) => {
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue
      const path = join(folder, e.name)
      if (e.isDirectory()) into(path, `${before}${e.name}/`)
      else if (e.isFile() && e.name.endsWith(".md")) see(before + e.name, path)
    }
  }
  into(realpathSync(root), "")
}

/** The files a tool may read, by name, with their sizes in bytes. */
export function listMemory(root: string): { name: string; bytes: number }[] {
  const out: { name: string; bytes: number }[] = []
  walk(root, (name, path) => {
    const s = look(path)
    if (s?.isFile() && s.nlink === 1) out.push({ name, bytes: s.size })
  })
  return out.sort((a, b) => (a.name < b.name ? -1 : 1))
}

/** Every line that holds the words, upper and lower case alike. */
export function searchMemory(
  root: string,
  words: string
): { name: string; line: number; text: string }[] {
  const plain = (s: string) => s.normalize("NFC").toLowerCase()
  const wanted = plain(words.trim())
  if (!wanted) no("Give the words to look for.")
  return listMemory(root).flatMap(({ name }) =>
    readMemory(root, name)
      .split("\n")
      .flatMap((text, i) =>
        plain(text).includes(wanted) ? [{ name, line: i + 1, text }] : []
      )
  )
}

/** Removes what a kill left halfway (D34). */
export function sweepMemory(root: string, now: number): void {
  const into = (folder: string) => {
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, e.name)
      if (e.isDirectory() && !e.name.startsWith(".")) into(path)
      else if (
        e.isFile() &&
        TEMPORARY.test(e.name) &&
        now - statSync(path).mtimeMs > LEFT_OVER_MS
      )
        rmSync(path, { force: true })
    }
  }
  into(realpathSync(root))
}
