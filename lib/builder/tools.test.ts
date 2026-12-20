import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest"

import { runTool, toolDefinitions, TOOL_NAMES, type ToolContext } from "./tools"
import {
  checkUrl,
  fetchPublic,
  isPublicAddress,
  WebError,
  WEB_LIMITS,
} from "@/lib/tutor/web"
import { Workspace, WorkspaceError, WORKSPACE_LIMITS } from "./workspace"

// Confinement of file and network access (tasks T004; plan: Shared course builder).

let dir: string
let ws: Workspace
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "plato-ws-"))
  ws = new Workspace(join(dir, "build"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("workspace", () => {
  it("reads, writes and lists files inside the root", () => {
    ws.write("notes/sources.md", "# Sources")
    ws.write("outline.json", "{}")
    expect(ws.read("notes/sources.md")).toBe("# Sources")
    expect(ws.list()).toEqual(["notes/sources.md", "outline.json"])
  })

  it.each([
    "../escape",
    "/etc/passwd",
    "a/../../b",
    "./x",
    "",
    ".hidden",
    "a//b",
    "a\\b",
    "x\0y",
  ])("refuses the path %j", (p) => {
    expect(() => ws.write(p, "x")).toThrow(WorkspaceError)
    expect(() => ws.read(p)).toThrow(WorkspaceError)
  })

  it("refuses paths through symbolic links", () => {
    mkdirSync(join(dir, "outside"))
    writeFileSync(join(dir, "outside", "secret"), "s")
    symlinkSync(join(dir, "outside"), join(ws.root, "link"))
    symlinkSync(join(dir, "outside", "secret"), join(ws.root, "file"))
    expect(() => ws.read("link/secret")).toThrow(WorkspaceError)
    expect(() => ws.write("link/new", "x")).toThrow(WorkspaceError)
    expect(() => ws.read("file")).toThrow(WorkspaceError)
    expect(() => ws.write("file", "x")).toThrow(WorkspaceError)
    expect(ws.list()).toEqual([])
  })

  it("bounds file size and total size", () => {
    expect(() =>
      ws.write("big", "x".repeat(WORKSPACE_LIMITS.fileBytes + 1))
    ).toThrow("larger than the file limit")
    const chunk = "x".repeat(WORKSPACE_LIMITS.fileBytes)
    const n = WORKSPACE_LIMITS.totalBytes / WORKSPACE_LIMITS.fileBytes
    for (let i = 0; i < n; i++) ws.write(`f${i}`, chunk)
    expect(() => ws.write("one-more", "x")).toThrow("full")
    ws.write("f0", "small") // replacing frees room
    ws.write("one-more", "x")
  })
})

describe("runTool", () => {
  const ctx = (): ToolContext => ({
    workspace: ws,
    allowed: ["workspace_read", "workspace_write"],
  })

  it("defines strict function tools", () => {
    expect(toolDefinitions().map((t) => t.name)).toEqual([...TOOL_NAMES])
    expect(toolDefinitions(["workspace_write"])[0]).toMatchObject({
      type: "function",
      strict: true,
      parameters: {
        required: ["path", "content"],
        additionalProperties: false,
      },
    })
  })

  it("runs allowed tools and returns refusals to the model instead of throwing", async () => {
    expect(
      await runTool(
        ctx(),
        "workspace_write",
        JSON.stringify({ path: "a.md", content: "hi" })
      )
    ).toMatchObject({ ok: true, activity: "Wrote a.md" })
    expect(
      JSON.parse(
        (await runTool(ctx(), "workspace_read", '{"path":"a.md"}')).output
      )
    ).toEqual({
      content: "hi",
      truncated: false,
    })
    const escape = await runTool(ctx(), "workspace_read", '{"path":"../x"}')
    expect(escape.ok).toBe(false)
    expect(JSON.parse(escape.output).error).toMatch(/not a workspace path/)
    expect(
      (await runTool(ctx(), "web_fetch", '{"url":"https://example.com"}')).ok
    ).toBe(false)
    expect((await runTool(ctx(), "shell", "{}")).ok).toBe(false)
    expect((await runTool(ctx(), "workspace_read", "[1]")).ok).toBe(false)
    const bad = await runTool(
      ctx(),
      "workspace_write",
      '{"path":"a.md","content":{}}'
    )
    expect(JSON.parse(bad.output).error).toMatch(/content must be a string/)
    expect(ws.read("a.md")).toBe("hi")
  })
})

/** Dials the test server's port in place of the URL's default port. */
function portTo(port: number) {
  return { port }
}
