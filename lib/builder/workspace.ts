// A build's file workspace (plan: Shared course builder). Model tools read
// and write only inside it: no absolute paths, no `..`, no symbolic links,
// and bounded sizes. Writes are atomic, so an interrupted step leaves either
// the old file or the new one.

import { randomUUID } from "node:crypto"
import {
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  fstatSync,
} from "node:fs"
import { join, relative, sep } from "node:path"

export const WORKSPACE_LIMITS = {
  fileBytes: 1024 * 1024,
  totalBytes: 32 * 1024 * 1024,
  files: 2000,
  pathChars: 200,
} as const

/** A refused or failed file operation, worded for the model and the log. */
export class WorkspaceError extends Error {
  override name = "WorkspaceError"
}

// Letters, digits, `.`, `_`, `-` per segment; `/` between segments.
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/

/** Checks a model-supplied relative path and returns its segments. */
export function checkPath(path: string): string[] {
  if (
    typeof path !== "string" ||
    !path ||
    path.length > WORKSPACE_LIMITS.pathChars
  )
    throw new WorkspaceError("The path is empty or too long")
  const parts = path.split("/")
  for (const p of parts)
    if (!SEGMENT.test(p) || p === "." || p === "..")
      throw new WorkspaceError(
        `"${path}" is not a workspace path. Use relative paths of letters, digits, ".", "_" and "-"`
      )
  return parts
}

export class Workspace {
  readonly root: string

  /** Creates the directory if needed. `root` must not be a symbolic link. */
  constructor(root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    if (lstatSync(root).isSymbolicLink())
      throw new WorkspaceError("The workspace root is a symbolic link")
    this.root = realpathSync(root)
  }

  /**
   * The absolute path for `path`, after checking that no existing component
   * is a symbolic link, so nothing resolves outside the root.
   */
  private resolve(path: string): string {
    const parts = checkPath(path)
    let at = this.root
    for (const p of parts) {
      at = join(at, p)
      let st
      try {
        st = lstatSync(at)
      } catch {
        continue // not created yet
      }
      if (st.isSymbolicLink())
        throw new WorkspaceError(`"${path}" passes through a link`)
    }
    const abs = join(this.root, ...parts)
    const rel = relative(this.root, abs)
    if (rel.startsWith("..") || rel.split(sep).includes(".."))
      throw new WorkspaceError(`"${path}" is outside the workspace`)
    return abs
  }

  read(path: string): string {
    const abs = this.resolve(path)
    let fd: number
    try {
      fd = openSync(abs, constants.O_RDONLY | constants.O_NOFOLLOW)
    } catch {
      throw new WorkspaceError(`"${path}" does not exist`)
    }
    try {
      const st = fstatSync(fd)
      if (!st.isFile()) throw new WorkspaceError(`"${path}" is not a file`)
      if (st.size > WORKSPACE_LIMITS.fileBytes)
        throw new WorkspaceError(`"${path}" is larger than the file limit`)
      return readFileSync(fd, "utf8")
    } finally {
      closeSync(fd)
    }
  }

  write(path: string, content: string): void {
    const bytes = Buffer.byteLength(content, "utf8")
    if (bytes > WORKSPACE_LIMITS.fileBytes)
      throw new WorkspaceError(`"${path}" is larger than the file limit`)
    const abs = this.resolve(path)
    const files = this.files()
    const existing = files.get(path)
    if (existing === undefined && files.size >= WORKSPACE_LIMITS.files)
      throw new WorkspaceError("The workspace has too many files")
    let total = 0
    for (const size of files.values()) total += size
    if (total - (existing ?? 0) + bytes > WORKSPACE_LIMITS.totalBytes)
      throw new WorkspaceError("The workspace is full")
    const parent = abs.slice(0, abs.lastIndexOf(sep))
    try {
      mkdirSync(parent, { recursive: true, mode: 0o700 })
    } catch {
      throw new WorkspaceError(`Cannot create the folder for "${path}"`)
    }
    // Re-check after creating folders: nothing on the way may be a link.
    this.resolve(path)
    const tmp = join(parent, `.tmp-${randomUUID()}`)
    writeFileSync(tmp, content, { flag: "wx", mode: 0o600 })
    try {
      renameSync(tmp, abs)
    } catch {
      rmSync(tmp, { force: true })
      throw new WorkspaceError(`Cannot write "${path}"`)
    }
  }

  /** Relative paths and sizes of every regular file, skipping links. */
  files(): Map<string, number> {
    const out = new Map<string, number>()
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const abs = join(dir, e.name)
        if (e.isDirectory()) walk(abs)
        else if (e.isFile() && !e.name.startsWith(".tmp-"))
          out.set(
            relative(this.root, abs).split(sep).join("/"),
            lstatSync(abs).size
          )
      }
    }
    walk(this.root)
    return out
  }

  list(): string[] {
    return [...this.files().keys()].sort()
  }
}
