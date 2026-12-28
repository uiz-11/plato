import { readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"

import { ne } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { openDb, type Db } from "@/lib/db/client"
import { migrate } from "@/lib/db/migrate"
import { entry, lesson, settings, subject, turn } from "@/lib/db/schema"
import { setDeleteHooks } from "@/lib/chat/delete-hooks"
import { backup } from "@/lib/db/files"
import { teacherWorld, TEACHER, type Script, type Start } from "@/test/teacher"

import {
  chatState,
  here,
  newChat,
  retry,
  runningChatTurns,
  say,
  stop,
  type ChatDeps,
} from "./actions"
import {
  entriesSince,
  insertOptions,
  insertPiece,
  learnerWords,
  messageContent,
  messagesBefore,
  partBefore,
} from "./chat"
import { deleteSubject } from "./delete-subject"
import { failOrphans } from "./lessons"
import { listSubjects } from "./subjects"
import { applyStaged, HERE_MS } from "./staged"
import { answerTools } from "./teacher-tools"
import { tick } from "./worker"

// v3 T003: a chat's actions, with the scripted teacher as the program and
// Plato's own tools behind it.

const PLANTED = "PLANTED-9c1e"

// Each test starts several programs.
vi.setConfig({ testTimeout: 20_000 })

let world: Awaited<ReturnType<typeof teacherWorld>>
let server: ReturnType<typeof createServer>
let db: Db
let deps: ChatDeps
/** Added to the real clock. */
let ahead: number

beforeEach(async () => {
  world = await teacherWorld()
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const answer = await answerTools(
      new Request("http://127.0.0.1/api/teacher-tools", {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
      })
    )
    res.writeHead(answer.status, Object.fromEntries(answer.headers))
    res.end(Buffer.from(await answer.arrayBuffer()))
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  db = openDb(join(world.dataDir, "plato.db"))
  migrate(db)
  ahead = 0
  deps = {
    db,
    now: () => Date.now() + ahead,
    zone: "Asia/Shanghai",
    teacher: {
      program: world.program,
      teacher: TEACHER,
      home: world.home,
      dataDir: world.dataDir,
    },
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
  }
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(async () => {
  for (const t of db.select().from(turn).all()) stop(deps, t.lessonId, t.id)
  await idle()
  server.closeAllConnections()
  await new Promise((r) => server.close(r))
  db.$client.close()
  await world.close()
  vi.restoreAllMocks()
})

const idle = () =>
  vi.waitFor(() => expect(runningChatTurns().size).toBe(0), { timeout: 8000 })
const hanging = (n = 1) =>
  vi.waitFor(() => expect(world.starts()[n - 1]?.hanging).toBe(true), {
    timeout: 8000,
  })

let ids = 0
const pageId = () => `page-id-${++ids}`
const chat = (id = pageId()) => newChat(deps, { id }).body.lessonId!
const send = (lessonId: string, text: string, id = pageId()) =>
  say(deps, lessonId, { id, text })

const write = (text: string) => ({
  tool: "write_page",
  args: { type: "text", text },
})
const piece = write("a piece")

const turns = () => db.select().from(turn).orderBy(turn.startedAt).all()
const said = () =>
  db
    .select()
    .from(entry)
    .all()
    .map((e) => [e.who, JSON.parse(e.body).text])
const lessonOf = (id: string) =>
  db
    .select()
    .from(lesson)
    .all()
    .find((l) => l.id === id)!

/** The fields of a start's message. */
const fields = (start: Start) =>
  JSON.parse(
    start.message.message.content[0].text!.split("\n").slice(1).join("\n")
  )
const sessionOf = (start: Start) =>
  start.argv[
    start.argv.indexOf(
      start.argv.includes("--resume") ? "--resume" : "--session-id"
    ) + 1
  ]

async function answer(lessonId: string, text: string, ...script: Script[]) {
  world.script(script)
  const sent = send(lessonId, text)
  await idle()
  return sent
}

describe("a new subject (D41)", () => {
  it("is an empty chat, made once for the page's id, with no call", () => {
    const a = newChat(deps, { id: "page-id-new" })
    const b = newChat(deps, { id: "page-id-new" })
    expect(b.body.lessonId).toBe(a.body.lessonId)
    // One, beside Reviews.
    expect(
      db.select().from(subject).where(ne(subject.id, "reviews")).all()
    ).toHaveLength(1)
    expect(lessonOf(a.body.lessonId!)).toMatchObject({
      number: 1,
      endedAt: null,
      agreedAt: null,
    })
    expect(lessonOf(a.body.lessonId!).sessionId).toBeTruthy()
    expect(said()).toEqual([])
    expect(turns()).toEqual([])
  })
})

describe("say (D46)", () => {
  it("shows writing at once, then saves the answer and resumes next time", async () => {
    const id = chat()
    world.script([
      {
        steps: [
          { tool: "name_subject", args: { name: "Rust" } },
          { wait: 50 },
          piece,
        ],
      },
    ])
    const sent = send(id, "one")
    expect(sent.body.state).toMatchObject({ writing: true, failure: null })
    await idle()
    expect(said()).toEqual([
      ["learner", "one"],
      ["tutor", "a piece"],
    ])
    const [first] = turns()
    expect(first).toMatchObject({ state: "done", afterEntryId: 1 })
    expect(first.firstPieceMs).toBeGreaterThanOrEqual(50)
    expect(chatState(db, id)).toEqual({
      writing: false,
      callId: null,
      failure: null,
      resetsAt: null,
      subjectName: "Rust",
    })

    await answer(id, "two", { steps: [piece] })
    const [a, b] = world.starts()
    expect(a.argv).toContain("--session-id")
    expect(b.argv).toContain("--resume")
    expect(sessionOf(b)).toBe(sessionOf(a))
    expect(fields(a)).toMatchObject({ new_session: true, subject_name: null })
    expect(fields(b)).toMatchObject({
      new_session: false,
      subject_name: "Rust",
      subject_id: fields(a).subject_id,
    })
    expect(b.message.message.content[1].text).toBe("two")
    expect(world.starts()).toHaveLength(2)
  })

  it("saves the closing words with done when nothing was written", async () => {
    const id = chat()
    await answer(id, "one", { steps: [{ words: "the words" }] })
    expect(said()).toEqual([
      ["learner", "one"],
      ["tutor", "the words"],
    ])
    expect(turns()[0]).toMatchObject({ state: "done" })
    expect(turns()[0].firstPieceMs).not.toBeNull()
  })

  it("takes the same id once, also while its answer is written", async () => {
    const id = chat()
    world.script([{ steps: [{ hang: true }] }])
    const first = send(id, "one", "page-id-same")
    await hanging()
    const again = send(id, "other words", "page-id-same")
    expect(again.status).toBe(200)
    expect(again.body).toMatchObject({ duplicate: true, id: first.body.id })
    expect(send(id, "two").status).toBe(409)
    expect(said()).toEqual([["learner", "one"]])
    expect(turns()).toHaveLength(1)
    expect(world.starts()).toHaveLength(1)
  })

  it("refuses words or an id it cannot take, and a lesson", () => {
    const id = chat()
    expect(send(id, "  \n ").status).toBe(400)
    expect(send(id, "x".repeat(10_001)).status).toBe(400)
    expect(send(id, "x", "a b").status).toBe(400)
    db.update(lesson).set({ sessionId: null }).run()
    expect(send(id, "x").status).toBe(404)
    expect(here(deps, id).status).toBe(404)
    expect(said()).toEqual([])
  })
})

describe("failures and Try again", () => {
  it.each([
    [
      "usage has run out",
      [{ error: "rate_limit", resetsAt: 1798158125 }],
      "usage_limit",
      1798158125000,
    ],
    ["not signed in", [{ error: "authentication_failed" }], "signed_out", null],
    ["nothing written", [{ exit: 1 }], "could_not_reply", null],
    ["partway", [piece, { exit: 1 }], "could_not_finish", null],
  ])("says %s", async (_, steps, failure, resetsAt) => {
    const id = chat()
    await answer(id, "one", { steps })
    expect(chatState(db, id)).toMatchObject({
      writing: false,
      failure,
      resetsAt,
      callId: turns()[0].id,
    })
    expect(lessonOf(id).failure).toBeNull()
    expect(world.starts()).toHaveLength(1)
  })

  it.each([
    ["nothing written", [{ hang: true }], "could_not_reply"],
    ["a piece written", [piece, { hang: true }], "could_not_finish"],
  ])("stops an answer at its time, %s", async (_, steps, failure) => {
    deps.teacher.timeoutMs = 1500
    const id = chat()
    await answer(id, "one", { steps })
    expect(chatState(db, id)!.failure).toBe(failure)
  })

  it("makes no call by itself after a failure", async () => {
    const id = chat()
    await answer(id, "one", { steps: [{ exit: 1 }] })
    expect(chatState(db, id)!.failure).toBe("could_not_reply")
    ahead = 300_000
    tick({ db, now: deps.now })
    await idle()
    expect(world.starts()).toHaveLength(1)
    expect(turns()).toHaveLength(1)
  })

  it("carries a message stopped before its first piece", async () => {
    const id = chat()
    world.script([{ steps: [{ hang: true }] }])
    send(id, "one")
    await hanging()
    stop(deps, id, turns()[0].id)
    await idle()
    await answer(id, "two", { steps: [piece] })
    expect(world.starts()).toHaveLength(2)
    expect(fields(world.starts()[1])).toMatchObject({
      last_answer: { state: "stopped", pieces: [] },
      unanswered: [{ text: "one" }],
    })
  })

  it("tries the same message once more, and only the latest failed turn", async () => {
    const id = chat()
    await answer(id, "one", { steps: [{ exit: 1 }] })
    const failed = turns()[0].id
    world.script([{ steps: [piece] }])
    retry(deps, id, failed)
    // A second press finds another turn last.
    retry(deps, id, failed)
    await idle()
    expect(world.starts()).toHaveLength(2)
    expect(world.starts()[1].message.message.content[1].text).toBe("one")
    expect(said().filter(([who]) => who === "learner")).toHaveLength(1)
    retry(deps, id, turns()[1].id)
    await idle()
    expect(world.starts()).toHaveLength(2)
  })

  it("drops Try again once a new message is sent", async () => {
    const id = chat()
    await answer(id, "one", { steps: [{ exit: 1 }] })
    const failed = turns()[0].id
    await answer(id, "two", { steps: [{ exit: 1 }] })
    retry(deps, id, failed)
    await idle()
    expect(world.starts()).toHaveLength(2)
    expect(fields(world.starts()[1]).unanswered).toMatchObject([
      { text: "one" },
    ])
  })

  it("keeps nothing of another agent's answer", async () => {
    const id = chat()
    await answer(id, "one", {
      init: { model: "another" },
      steps: [write(PLANTED), { words: PLANTED }],
    })
    expect(chatState(db, id)!.failure).toBe("could_not_reply")
    const tables = db.$client
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[]
    const all = tables.flatMap((t) =>
      db.$client.prepare(`SELECT * FROM "${t.name}"`).all()
    )
    expect(JSON.stringify(all)).not.toContain(PLANTED)
    // The control: the search does find what a checked session writes.
    await answer(id, "two", { steps: [write(PLANTED)] })
    expect(JSON.stringify(db.select().from(entry).all())).toContain(PLANTED)
  })

  it("counts the first piece from the message, a lost start included", async () => {
    const id = chat()
    await answer(id, "one", { steps: [piece] })
    const old = lessonOf(id).sessionId!
    world.script([
      { steps: [{ wait: 2000 }, { lost: true }] },
      { steps: [piece] },
    ])
    send(id, "two")
    await idle()
    const fresh = lessonOf(id).sessionId!
    expect(fresh).not.toBe(old)
    const [, lost, again] = world.starts()
    expect(sessionOf(lost)).toBe(old)
    expect(fields(lost).new_session).toBe(false)
    expect(sessionOf(again)).toBe(fresh)
    expect(fields(again).new_session).toBe(true)
    expect(turns()[1].firstPieceMs).toBeGreaterThanOrEqual(2000)
    await answer(id, "three", { steps: [piece] })
    expect(sessionOf(world.starts()[3])).toBe(fresh)
    expect(world.starts()[3].argv).toContain("--resume")
  })

  it("answers the 200th message like the second", async () => {
    const id = chat()
    db.transaction(() => {
      for (let i = 0; i < 198; i++)
        db.insert(entry)
          .values({
            lessonId: id,
            who: "learner",
            kind: "text",
            body: JSON.stringify({ text: `m${i}` }),
            createdAt: deps.now(),
          })
          .run()
    })
    await answer(id, "199th", { steps: [piece] })
    await answer(id, "200th", { steps: [piece] })
    const last = fields(world.starts()[1])
    expect(Object.keys(last).sort()).toEqual([
      "new_session",
      "now",
      "previous_message_at",
      "sent_at",
      "subject_id",
      "subject_name",
    ])
    expect(turns().map((t) => t.state)).toEqual(["done", "done"])
  })
})

describe("stop, and one program at a time (D47)", () => {
  it("stops a writing turn with no reason", async () => {
    const id = chat()
    world.script([{ steps: [piece, { hang: true }] }])
    send(id, "one")
    await hanging()
    const callId = turns()[0].id
    expect(stop(deps, id, "another").body.state!.writing).toBe(true)
    expect(stop(deps, id, callId).body.state).toMatchObject({
      writing: false,
      failure: null,
      callId: null,
    })
    await idle()
    expect(turns()[0]).toMatchObject({ state: "stopped", failure: null })
  })

  it("starts the next program only when the last has gone", async () => {
    const id = chat()
    world.script([
      { match: "one", steps: [{ hang: true, ignoreTerm: true }] },
      { match: "two", steps: [piece] },
    ])
    send(id, "one")
    await hanging()
    const pid = world.starts()[0].pid
    stop(deps, id, turns()[0].id)
    expect(send(id, "two").body.state!.writing).toBe(true)
    // Killed after 1 s; until then the second has not started.
    await new Promise((r) => setTimeout(r, 500))
    expect(world.starts()).toHaveLength(1)
    await idle()
    expect(() => process.kill(pid, 0)).toThrow()
    expect(world.starts()).toHaveLength(2)
    expect(turns()[1].state).toBe("done")
  })

  it("never starts a turn stopped while it waited", async () => {
    const id = chat()
    world.script([{ steps: [{ hang: true, ignoreTerm: true }] }])
    send(id, "one")
    await hanging()
    stop(deps, id, turns()[0].id)
    send(id, "two")
    stop(deps, id, turns()[1].id)
    expect(turns()[1].state).toBe("stopped")
    await idle()
    expect(world.starts()).toHaveLength(1)
  })

  it("answers two chats at once, both changing one memory file", async () => {
    writeFileSync(join(world.classroom, "learner.md"), "a: 1\nb: 1\n")
    const edit = (old: string, text: string) => ({
      tool: "memory_edit",
      args: { path: "learner.md", old, text },
    })
    const a = chat()
    const b = chat()
    world.script([
      { match: "first", steps: [{ wait: 300 }, edit("a: 1", "a: 2"), piece] },
      { match: "second", steps: [{ wait: 300 }, edit("b: 1", "b: 2"), piece] },
    ])
    send(a, "first")
    send(b, "second")
    await vi.waitFor(() => expect(world.starts()).toHaveLength(2), {
      timeout: 8000,
    })
    expect(runningChatTurns().size).toBe(2)
    await idle()
    expect(readFileSync(join(world.classroom, "learner.md"), "utf8")).toBe(
      "a: 2\nb: 2\n"
    )
  })
})

describe("a restart, an upgrade and a delete (D48)", () => {
  const old = () => ({ db, now: deps.now })

  it("gives a turn left running its reason, and a lesson's as before", async () => {
    const [a, b] = [chat(), chat()]
    for (const [i, id] of [a, b].entries())
      db.insert(turn)
        .values({ id: `t${i}`, lessonId: id, seq: 1, startedAt: 1 })
        .run()
    db.insert(entry)
      .values({
        lessonId: b,
        who: "tutor",
        kind: "text",
        body: "{}",
        turnId: "t1",
        createdAt: 1,
      })
      .run()
    expect(failOrphans(db, new Set(), 2)).toBe(2)
    expect(chatState(db, a)!.failure).toBe("could_not_reply")
    expect(chatState(db, b)!.failure).toBe("could_not_finish")
    expect([lessonOf(a).failure, lessonOf(b).failure]).toEqual([null, null])
    expect(world.starts()).toHaveLength(0)
  })

  it("holds a staged upgrade for 5 minutes after the page says the learner is there", () => {
    const id = chat()
    symlinkSync(world.home, join(world.root, "next"))
    const exit = vi.fn()
    const apply = () =>
      applyStaged({
        db,
        now: deps.now,
        folder: world.root,
        running: () => 0,
        backupRunning: () => false,
        exit,
      })
    expect(here(deps, id).status).toBe(200)
    expect(apply()).toBe("hold")
    ahead = HERE_MS
    expect(apply()).toBe("exit")
    expect(exit).toHaveBeenCalledWith(0)
  })

  it("leaves a turn being written, and one waiting, to a look", async () => {
    const id = chat()
    world.script([{ steps: [{ hang: true, ignoreTerm: true }] }])
    const exit = vi.fn()
    const look = () => {
      // An hour on: nobody was there for a long time.
      ahead = 3_600_000
      const { repaired } = tick(old(), {
        folder: world.root,
        backupRunning: () => false,
        exit,
      })
      ahead = 0
      return repaired
    }
    writeFileSync(join(world.root, "next"), "")
    send(id, "one")
    await hanging()
    expect(look()).toBe(0)
    stop(deps, id, turns()[0].id)
    send(id, "two")
    expect(world.starts()).toHaveLength(1)
    // The second waits, and only it is left running.
    expect(look()).toBe(0)
    expect(turns()[1].state).toBe("running")
    expect(exit).not.toHaveBeenCalled()
    stop(deps, id, turns()[1].id)
    await idle()
    look()
    expect(exit).toHaveBeenCalledWith(0)
  })

  it("leaves the teacher of a subject whose delete failed writing (v2.3 D7)", async () => {
    const id = chat("page-id-kept")
    world.script([{ steps: [{ hang: true }] }])
    send(id, "one")
    await hanging()
    vi.stubEnv("PLATO_TEST_HOOKS", "1")
    setDeleteHooks({ failOnce: true })
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(deleteSubject(old(), "page-id-kept").status).toBe(500)
    vi.unstubAllEnvs()
    expect(() => process.kill(world.starts()[0].pid, 0)).not.toThrow()
    expect(turns()[0].state).toBe("running")
  })

  it("stops the teacher of a deleted subject, and keeps nothing of it", async () => {
    const kept = chat()
    await answer(kept, "kept", { steps: [piece] })
    const id = chat("page-id-gone")
    world.script([{ steps: [write(PLANTED), { hang: true }] }])
    send(id, PLANTED)
    await hanging(2)
    const pid = world.starts().at(-1)!.pid
    const at = Date.now()
    const done = deleteSubject(old(), "page-id-gone")
    await done.cleaned
    await idle()
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), {
      timeout: 1000,
      interval: 20,
    })
    expect(Date.now() - at).toBeLessThan(1500)
    for (const file of ["plato.db", "plato.db-wal"]) {
      let bytes = ""
      try {
        bytes = readFileSync(join(world.dataDir, file), "latin1")
      } catch {}
      expect(bytes).not.toContain(PLANTED)
    }
    expect(said()).toEqual([
      ["learner", "kept"],
      ["tutor", "a piece"],
    ])
  })
})

describe("a question's options (v3.2 T001)", () => {
  // A formula has no words: the list's line has to come from the question.
  const ask = (...options: string[]) => ({
    tool: "write_page",
    args: { type: "question", text: "$$\nx^2\n$$", options },
  })
  const kinds = (id: string) => partBefore(db, id).map((e) => e.kind)
  const optionsOf = (id: string) =>
    partBefore(db, id)
      .filter((e) => e.kind === "options")
      .map((e) => (e as unknown as { options: string[] }).options)

  it("saves them as an entry of their own, after the question, when the answer ends", async () => {
    const id = chat()
    world.script([{ steps: [ask("a", "b"), { wait: 500 }] }])
    send(id, "one")
    await vi.waitFor(() => expect(kinds(id)).toEqual(["text", "question"]), {
      timeout: 8000,
    })
    await idle()
    const [, question, options] = partBefore(db, id)
    expect(options).toMatchObject({
      kind: "options",
      who: "teacher",
      question: question.id,
      options: ["a", "b"],
      turnId: question.turnId,
    })
    expect(entriesSince(db, id, question.id)).toEqual([options])
    // No migration: the column says question (D6).
    expect(db.select().from(entry).all().at(-1)!.kind).toBe("question")
  })

  /** A chat whose one answer ended with options. */
  async function asked() {
    const id = chat()
    await answer(id, "one", { steps: [ask("a", "b")] })
    return id
  }

  it("takes no piece after them", async () => {
    const id = chat()
    await answer(id, "one", {
      steps: [
        ask("a", "b"),
        { tool: "write_page", args: { type: "text", text: "more" } },
      ],
    })
    expect(kinds(id)).toEqual(["text", "question", "options"])
  })

  it("is passed over by the list of subjects", async () => {
    await asked()
    expect(listSubjects(db)[0].last).toEqual({
      by: "teacher",
      kind: "formula",
    })
  })

  it("is not among the last answer's pieces", async () => {
    const id = await asked()
    // Only a turn that ended well has options, so this one is marked stopped
    // by hand.
    db.update(turn).set({ state: "stopped" }).run()
    await answer(id, "two", { steps: [piece] })
    expect(fields(world.starts()[1]).last_answer.pieces).toEqual([
      { type: "question", text: "$$\nx^2\n$$" },
    ])
  })

  it("has none when the answer is stopped", async () => {
    const id = chat()
    world.script([{ steps: [ask("a", "b"), { hang: true }] }])
    send(id, "one")
    await hanging()
    stop(deps, id, turns()[0].id)
    await idle()
    expect(kinds(id)).toEqual(["text", "question"])
  })

  it("has none when Plato was killed before the end", async () => {
    const id = chat()
    world.script([{ steps: [ask("a", "b"), { wait: 500 }] }])
    send(id, "one")
    await vi.waitFor(() => expect(kinds(id)).toHaveLength(2), {
      timeout: 8000,
    })
    // What the next start does with a turn left running.
    failOrphans(db, new Set(), deps.now())
    await idle()
    expect(kinds(id)).toEqual(["text", "question"])
  })

  it("has only the new answer's after Try again", async () => {
    const id = chat()
    await answer(id, "one", { steps: [ask("a", "b"), { exit: 1 }] })
    expect(chatState(db, id)!.failure).toBe("could_not_finish")
    expect(optionsOf(id)).toEqual([])
    world.script([{ steps: [ask("c", "d")] }])
    retry(deps, id, turns()[0].id)
    await idle()
    expect(optionsOf(id)).toEqual([["c", "d"]])
  })

  it("is in a backup", async () => {
    const id = chat()
    await answer(id, "one", { steps: [ask("a", "b")] })
    const dest = join(world.root, "copy")
    backup(join(world.dataDir, "plato.db"), join(world.root, "built"), dest)
    const copy = openDb(join(dest, "plato.db"))
    expect(partBefore(copy, id)).toEqual(partBefore(db, id))
    expect(partBefore(copy, id).at(-1)!.kind).toBe("options")
    copy.$client.close()
  })
})

describe("a press (v3.2 T002)", () => {
  const NOT_SURE_TOLD =
    "not sure (a button Plato adds: the learner does not know)"
  const OPTIONS = ["a http://a.example.com/x", "b", "c"]

  /** A chat whose first answer ended with a question and its options. */
  async function asked() {
    const id = chat()
    await answer(id, "one", {
      steps: [
        {
          tool: "write_page",
          args: { type: "question", text: "Which?", options: OPTIONS },
        },
      ],
    })
    const [, question, options] = partBefore(db, id)
    return { id, question: question.id, at: options.id }
  }

  /** The same without a call of the teacher, for the runs that need many. */
  function seeded() {
    const id = chat()
    const turnId = crypto.randomUUID()
    db.insert(turn)
      .values({
        id: turnId,
        lessonId: id,
        seq: 1,
        afterEntryId: 0,
        startedAt: deps.now(),
        state: "done",
      })
      .run()
    const question = insertPiece(
      db,
      id,
      turnId,
      { type: "question", text: "Which?" },
      deps.now()
    )
    insertOptions(db, id, turnId, { question, options: OPTIONS }, deps.now())
    const at = partBefore(db, id).at(-1)!.id
    return { id, question, at }
  }
  const press = (
    id: string,
    entryId: number,
    index: number | null,
    clientId = pageId()
  ) => say(deps, id, { id: clientId, option: { entry: entryId, index } })
  const messages = (id: string) =>
    partBefore(db, id)
      .filter((e) => e.who === "learner")
      .slice(1)
      .map((e) => e as unknown as { text: string; option?: unknown })
  const told = () => fields(world.starts().at(-1)!)
  const looked = (id: string, before?: number) => [
    ...messagesBefore(db, id, "UTC", before),
  ]
  const optionsText = (id: string) =>
    looked(id).find((m) => m.text.startsWith("Options:"))!.text
  const list = OPTIONS.map((o) => `- ${o}`).join("\n")

  it.each([0, 1, 2, null])(
    "sends option %s as the learner's message and tells the teacher",
    async (index) => {
      const { id, at } = await asked()
      world.script([{ steps: [piece] }])
      const got = press(id, at, index)
      expect(got.status).toBe(200)
      await idle()
      const text = index === null ? "Not sure" : OPTIONS[index]
      expect(messages(id)).toMatchObject([
        { text, option: { entry: at, index }, id: got.body.id },
      ])
      expect(world.starts()).toHaveLength(2)
      const pressed = index === null ? NOT_SURE_TOLD : text
      expect(told().option).toEqual({
        question: "Which?",
        options: OPTIONS,
        pressed,
      })
      expect(world.starts()[1].message.message.content[1].text).toBe(text)
      expect(optionsText(id)).toBe(`Options:\n${list}\nPressed: ${pressed}`)
    }
  )

  it("says Not sure in the saved language", async () => {
    db.update(settings).set({ language: "zh" }).run()
    const { id, at } = await asked()
    press(id, at, null)
    await idle()
    expect(messages(id)[0].text).toBe("不确定")
  })

  it("is not told of a typed answer, and marks no option", async () => {
    const { id } = await asked()
    await answer(id, "b", { steps: [piece] })
    expect(told()).not.toHaveProperty("option")
    expect(optionsText(id)).toBe(`Options:\n${list}`)
  })

  it("is told again when the teacher failed to answer it", async () => {
    const { id, at } = await asked()
    world.script([{ steps: [{ exit: 1 }] }])
    press(id, at, 1)
    await idle()
    await answer(id, "so?", { steps: [piece] })
    expect(told().unanswered).toEqual([
      expect.objectContaining({
        text: "b",
        option: { question: "Which?", options: OPTIONS, pressed: "b" },
      }),
    ])
    expect(told()).not.toHaveProperty("option")
  })

  it("tells look_back the question and the options when a read is cut between them", async () => {
    const { id, question, at } = await asked()
    press(id, at, 1)
    await idle()
    const newer = looked(id).filter((m) => m.id >= at)
    const older = looked(id, at)
    expect(newer.at(-1)!.id).toBe(at)
    expect(newer.at(-1)!.text).toContain("Pressed: b")
    expect(older[0]).toMatchObject({ id: question, text: "Which?" })
    // The press is found also when it is past `before`.
    expect(looked(id, at + 1)[0].text).toContain("Pressed: b")
  })

  it("does not count as written by the learner", async () => {
    const { id, at } = await asked()
    press(id, at, 0)
    await idle()
    expect([...learnerWords(db, id)]).toEqual(["one"])
    await answer(id, OPTIONS[0], { steps: [piece] })
    expect([...learnerWords(db, id)]).toEqual(["one", OPTIONS[0]])
  })

  it("renews the subject's time and says the learner is there", async () => {
    const { id, at } = await asked()
    ahead = 3_600_000
    const from = deps.now()
    press(id, at, 1)
    expect(
      db.select().from(subject).where(ne(subject.id, "reviews")).get()!
        .lastWorkedAt
    ).toBeGreaterThanOrEqual(from)
    expect(lessonOf(id).lastHereAt).toBeGreaterThanOrEqual(from)
    await idle()
  })

  it("is taken once when it is sent again with its id", async () => {
    const { id, at } = await asked()
    const first = press(id, at, 1, "press-again")
    await idle()
    const again = say(deps, id, { id: "press-again", option: "anything" })
    expect(again.body).toMatchObject({ id: first.body.id, duplicate: true })
    await idle()
    expect(messages(id)).toHaveLength(1)
    expect(world.starts()).toHaveLength(2)
  })

  it("is refused, and nothing is saved, when its options are not there", async () => {
    const { id, question, at } = await asked()
    const other = await asked()
    const before = partBefore(db, id)
    for (const [status, entryId, index] of [
      [409, other.at, 0],
      [409, question, 0],
      [409, 9999, 0],
      [400, at, 3],
      [400, at, -1],
      [400, at, 0.5],
      [400, at + 0.5, 0],
    ] as [number, number, number][]) {
      const got = press(id, entryId, index)
      expect(got.status, `${entryId} ${index}`).toBe(status)
      if (status === 409) expect(got.body.state).toMatchObject({ callId: null })
    }
    for (const bad of [
      { option: null },
      { option: { entry: at } },
      { option: { entry: at, index: 0 }, text: "" },
      { option: { entry: at, index: 0 }, pictures: [Buffer.from("x")] },
    ])
      expect(say(deps, id, { id: pageId(), ...bad }).status).toBe(400)
    expect(partBefore(db, id)).toEqual(before)
    expect(turns()).toHaveLength(2)
  })

  it("is refused while the teacher writes, also with a wrong index", async () => {
    const { id, at } = await asked()
    world.script([{ steps: [{ hang: true }] }])
    send(id, "typed")
    await hanging(2)
    for (const index of [0, 9]) {
      const got = press(id, at, index)
      expect(got.status).toBe(409)
      expect(got.body.state).toMatchObject({ writing: true })
      expect(got.body.error).toBe("The teacher is writing")
    }
    expect(messages(id)).toHaveLength(1)
  })

  it("is refused after a learner's message", async () => {
    const { id, at } = await asked()
    await answer(id, "typed", { steps: [piece] })
    expect(press(id, at, 0).status).toBe(409)
    expect(messages(id)).toHaveLength(1)
  })

  // SC-004 on the server: the calls arrive one after the other with no wait,
  // as two requests do in one process.
  type Say = (id: string, at: number) => ReturnType<typeof say>
  it.each<[string, Say, Say]>([
    [
      "the same option twice",
      (id, at) => press(id, at, 1),
      (id, at) => press(id, at, 1),
    ],
    [
      "two different options",
      (id, at) => press(id, at, 0),
      (id, at) => press(id, at, 1),
    ],
    [
      "an option and a typed message",
      (id, at) => press(id, at, 1),
      (id) => send(id, "typed"),
    ],
  ])(
    "takes the first of %s, each first 20 times",
    async (_, a, b) => {
      for (const pair of [
        [a, b],
        [b, a],
      ])
        for (let i = 0; i < 20; i++) {
          const { id, at } = seeded()
          const got = pair.map((f) => f(id, at).status)
          expect(got).toEqual([200, 409])
          expect(
            partBefore(db, id).filter((e) => e.who === "learner")
          ).toHaveLength(1)
        }
      await idle()
      expect(turns()).toHaveLength(80)
    },
    60_000
  )

  it("is in a backup", async () => {
    const { id, at } = await asked()
    press(id, at, 1)
    await idle()
    const dest = join(world.root, "copy")
    backup(join(world.dataDir, "plato.db"), join(world.root, "built"), dest)
    const copy = openDb(join(dest, "plato.db"))
    expect(partBefore(copy, id)).toEqual(partBefore(db, id))
    expect(
      partBefore(copy, id).findLast((e) => e.who === "learner")
    ).toHaveProperty("option", { entry: at, index: 1 })
    copy.$client.close()
  })
})
