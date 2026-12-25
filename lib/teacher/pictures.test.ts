import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { entry, lesson, picture, subject, turn } from "@/lib/db/schema"
import { createTestDb } from "@/test/db"
import {
  chunk,
  jpeg,
  picture as whole,
  png,
  PNG_HEAD,
  small,
} from "@/test/pictures"

import { say, stop, type ChatDeps } from "./actions"
import {
  entriesSince,
  messageContent,
  messagesBefore,
  partBefore,
} from "./chat"
import { saidOf } from "./gate"
import { check, insertPictures, pictureOf, read } from "./pictures"

// v3 T006, the server's half. Limits are written out here, never read from the
// code, so a changed limit turns these red.

let t: ReturnType<typeof createTestDb>
let deps: ChatDeps

beforeEach(() => {
  t = createTestDb()
  for (const id of ["c", "other"]) {
    t.db.insert(subject).values({ id, createdAt: 0, lastWorkedAt: 0 }).run()
    t.db
      .insert(lesson)
      .values({ id, subjectId: id, number: 1, sessionId: id, createdAt: 0 })
      .run()
  }
  deps = {
    db: t.db,
    now: () => Date.UTC(2026, 11, 24, 10),
    zone: "UTC",
    // Nothing is started: a missing profile fails the turn at once.
    teacher: {
      program: "/nowhere/claude",
      teacher: "nobody",
      home: "/nowhere",
      dataDir: "/nowhere",
    },
    address: "http://127.0.0.1:1/",
  }
})
afterEach(() => t.close())

/** A saved message of the learner with these pictures; gives their ids. */
function said(text: string, pictures: Buffer[] = [], lessonId = "c") {
  const id = t.db
    .insert(entry)
    .values({
      lessonId,
      who: "learner",
      kind: "text",
      body: JSON.stringify({ text }),
      createdAt: 0,
    })
    .returning({ id: entry.id })
    .get().id
  const checked = check(
    pictures,
    pictures.map(() => small("SMALL"))
  )
  if (typeof checked === "string") throw new Error(checked)
  insertPictures(t.db, id, checked)
  return {
    id,
    pictures: t.db
      .select()
      .from(picture)
      .all()
      .filter((p) => p.entryId === id)
      .map((p) => String(p.id)),
  }
}

let seq = 0
function call(id: string, afterEntryId: number) {
  t.db.update(turn).set({ state: "stopped" }).run()
  t.db
    .insert(turn)
    .values({
      id,
      lessonId: "c",
      seq: ++seq,
      afterEntryId,
      state: "running",
      startedAt: 0,
    })
    .run()
  return id
}

/** What the teacher is given: the fields, then each block after them. */
function given(turnId: string) {
  const [first, ...rest] = messageContent(t.db, turnId, {
    newSession: false,
    now: 0,
    zone: "UTC",
  })
  const { text } = first as { text: string }
  return {
    fields: JSON.parse(text.split("\n").slice(1).join("\n")),
    rest: rest.map((b) =>
      b.type === "text"
        ? b.text
        : [b.source.media_type, Buffer.from(b.source.data, "base64")]
    ),
  }
}

describe("what is a whole picture (D90)", () => {
  it("reads the type and the size from the bytes", () => {
    expect(read(png(300, 200))).toEqual({
      type: "image/png",
      width: 300,
      height: 200,
    })
    expect(read(jpeg(300, 200))).toEqual({
      type: "image/jpeg",
      width: 300,
      height: 200,
    })
  })

  it("takes stuffed bytes, restart marks, padding and a second scan in a JPEG", () => {
    const scan = Buffer.from("ffda000801010000 3f00".replace(" ", ""), "hex")
    const data = jpeg(8, 9)
    const body = data.subarray(0, -2)
    const end = Buffer.from([0xff, 0xd9])
    for (const extra of [
      Buffer.from([0xff, 0, 1, 0xff, 0xd0, 2, 0xff, 0xd7, 3]),
      Buffer.concat([Buffer.from([0xff]), scan, Buffer.from([1, 2])]),
    ])
      expect(read(Buffer.concat([body, extra, end]))).toMatchObject({
        width: 8,
        height: 9,
      })
  })

  const good = png(4, 3)
  const damaged = Buffer.from(good)
  damaged[45] ^= 1
  const idat = chunk("IDAT", Buffer.from([1]))
  const ihdr = good.subarray(8, 33)
  const photo = jpeg(4, 3)
  const noFrame = Buffer.concat([photo.subarray(0, 2), photo.subarray(2 + 13)])
  it.each<[string, Buffer]>([
    ["nothing", Buffer.alloc(0)],
    ["words", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")],
    ["a GIF", Buffer.from("GIF89a\x01\x00\x01\x00")],
    ["a PNG cut by one byte", good.subarray(0, -1)],
    ["a PNG without its end", good.subarray(0, -12)],
    ["a PNG with a damaged byte", damaged],
    ["a PNG with something after its end", Buffer.concat([good, idat])],
    [
      "a PNG with no size first",
      Buffer.concat([PNG_HEAD, idat, good.subarray(8)]),
    ],
    ["a PNG with no drawing", Buffer.concat([PNG_HEAD, ihdr, chunk("IEND")])],
    ["a PNG of no width", png(0, 3)],
    ["a JPEG cut by one byte", photo.subarray(0, -1)],
    ["a JPEG with something after its end", Buffer.concat([photo, idat])],
    [
      "a JPEG without a scan",
      Buffer.concat([photo.subarray(0, 15), Buffer.from([0xff, 0xd9])]),
    ],
    ["a JPEG without a frame", noFrame],
    [
      "a JPEG with its scan before its frame",
      Buffer.concat([
        photo.subarray(0, 2),
        photo.subarray(15, -2),
        photo.subarray(2, 15),
        photo.subarray(15),
      ]),
    ],
    ["a JPEG of no height", jpeg(4, 0)],
  ])("refuses %s", (_, data) => expect(read(data)).toBeNull())
})

describe("say with pictures (D88, D90)", () => {
  const MB = 1_048_576
  const send = (
    pictures: Buffer[],
    smalls = pictures.map(() => small()),
    text = "words",
    id = "page-id-1"
  ) => say(deps, "c", { id, text, pictures, smalls })
  const saved = () =>
    [entry, turn, picture].map(
      (table) => t.db.select().from(table).all().length
    )

  it.each<[string, Buffer[], Buffer[]?, string?]>([
    ["no text and no picture", [], [], " \n"],
    ["a 5th", Array.from({ length: 5 }, () => whole())],
    ["a small copy too few", [whole(), whole()], [small()]],
    ["a small copy too many", [whole()], [small(), small()]],
    ["a file that is no picture", [Buffer.from("words")]],
    ["a second one that is no picture", [whole(), Buffer.from("words")]],
    ["one byte over 1 MB", [whole("", MB + 1)]],
    ["2,001 px across", [png(2001, 10)]],
    ["2,001 px high", [png(10, 2001)]],
    ["a small copy that is no picture", [whole()], [Buffer.from("words")]],
    ["a small copy that is a PNG", [whole()], [png(40, 30)]],
    [
      "a small copy one byte over 512 KB",
      [whole()],
      [jpeg(40, 30, { bytes: 524_289 })],
    ],
    ["a small copy 661 px wide", [whole()], [jpeg(661, 30)]],
    ["a small copy 641 px high", [whole()], [jpeg(40, 641)]],
  ])("refuses %s and saves nothing", (_, pictures, smalls, text) => {
    const answer = send(pictures, smalls, text)
    expect(answer.status).toBe(400)
    expect(answer.body.error).toEqual(expect.any(String))
    expect(saved()).toEqual([0, 0, 0])
  })

  it("takes four at every limit", () => {
    const four = [
      whole("", MB),
      png(2000, 10),
      png(10, 2000),
      jpeg(2000, 2000, { bytes: MB }),
    ]
    const smalls = four.map(() => jpeg(660, 640, { bytes: 524_288 }))
    const answer = send(four, smalls, "")
    expect(answer.status).toBe(200)
    stop(deps, "c", t.db.select().from(turn).get()!.id)
    const rows = t.db.select().from(picture).all()
    expect(rows.map((r) => [r.position, r.type, r.width, r.height])).toEqual([
      [0, "image/png", 40, 30],
      [1, "image/png", 2000, 10],
      [2, "image/png", 10, 2000],
      [3, "image/jpeg", 2000, 2000],
    ])
    expect(rows.every((r, i) => r.data.equals(four[i]))).toBe(true)
    expect(rows.every((r, i) => r.small.equals(smalls[i]))).toBe(true)
    expect(partBefore(t.db, "c")[0]).toMatchObject({ text: "" })
  })

  it("looks the id up first: what came with it does not matter", () => {
    const first = send([whole()])
    stop(deps, "c", t.db.select().from(turn).get()!.id)
    const before = saved()
    const again = send([Buffer.from("words")], [], "")
    expect(again).toMatchObject({
      status: 200,
      body: { duplicate: true, id: first.body.id },
    })
    expect(saved()).toEqual(before)
  })
})

describe("the form (D88, D90)", () => {
  const form = (parts: [string, string | Buffer][]) => {
    const body = new FormData()
    for (const [name, value] of parts)
      if (typeof value === "string") body.append(name, value)
      else body.append(name, new Blob([new Uint8Array(value)]), "x.exe")
    return new Request("http://plato/", { method: "POST", body })
  }

  it("keeps the words, and each picture in its order", async () => {
    const [a, b, c, d] = [whole("a"), whole("b"), small("c"), small("d")]
    expect(
      await saidOf(
        form([
          ["id", "page-id-1"],
          ["text", "它\n\nis “it”\n"],
          ["picture", a],
          ["small", c],
          ["picture", b],
          ["small", d],
        ])
      )
    ).toEqual({
      id: "page-id-1",
      text: "它\n\nis “it”\n",
      pictures: [a, b],
      smalls: [c, d],
    })
  })

  it("still takes JSON", async () => {
    const body = JSON.stringify({ id: "a", text: "b" })
    expect(
      await saidOf(new Request("http://plato/", { method: "POST", body }))
    ).toEqual({ id: "a", text: "b" })
  })

  it("reads nothing from a broken form", async () => {
    const headers = { "content-type": "multipart/form-data; boundary=x" }
    expect(
      await saidOf(
        new Request("http://plato/", { method: "POST", headers, body: "--y" })
      )
    ).toEqual({})
  })

  it("takes a body of exactly 7 MB, and reads a longer one to its end", async () => {
    const LIMIT = 7_340_032
    const head =
      '--x\r\nContent-Disposition: form-data; name="text"\r\n\r\nwords' +
      '\r\n--x\r\nContent-Disposition: form-data; name="more"\r\n\r\n'
    const end = "\r\n--x--\r\n"
    const sized = (bytes: number) => {
      const all = Buffer.from(
        head + "a".repeat(bytes - head.length - end.length) + end
      )
      let at = 0
      const body = new ReadableStream({
        pull(c) {
          if (at >= all.length) return c.close()
          c.enqueue(new Uint8Array(all.subarray(at, (at += 1_000_000))))
        },
      })
      const request = new Request("http://plato/", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x" },
        body,
        duplex: "half",
      } as RequestInit)
      return { request, all: () => at >= all.length }
    }
    expect(await saidOf(sized(LIMIT).request)).toMatchObject({ text: "words" })
    expect(await saidOf(sized(LIMIT + 1).request)).toBeNull()
    const long = sized(20_000_000)
    expect(await saidOf(long.request)).toBeNull()
    expect(long.all()).toBe(true)
  })
})

describe("what the page gets (D86)", () => {
  it("names a message's pictures with their size, in parts and in the stream", () => {
    said("none")
    const { id } = said("two", [png(30, 20), jpeg(7, 9)])
    const shown = [
      { id: 1, width: 30, height: 20 },
      { id: 2, width: 7, height: 9 },
    ]
    for (const events of [partBefore(t.db, "c"), entriesSince(t.db, "c", 0)]) {
      expect(events[0]).not.toHaveProperty("pictures")
      expect(events[1]).toMatchObject({ id, pictures: shown })
    }
  })
})

describe("what the teacher is given (D91, D92)", () => {
  it("gives each picture after its line, once the words are done", () => {
    const [a, b] = [png(3, 2), jpeg(5, 4)]
    const m = said("look", [a, b])
    const { fields, rest } = given(call("t", m.id))
    expect(fields.pictures).toEqual(m.pictures)
    expect(rest).toEqual([
      "look",
      `Picture ${m.pictures[0]}:`,
      ["image/png", a],
      `Picture ${m.pictures[1]}:`,
      ["image/jpeg", b],
    ])
  })

  it("has no block of words without words, and no field without pictures", () => {
    const only = said("", [whole()])
    expect(given(call("t", only.id)).rest).toHaveLength(2)
    const words = said("words")
    const { fields } = given(call("u", words.id))
    expect(fields).not.toHaveProperty("pictures")
    expect(fields.unanswered).toEqual([
      expect.objectContaining({ text: "", pictures: only.pictures }),
    ])
  })

  it("gives at most 8: this message's, then the newest unanswered; names the rest", () => {
    const old = said("old", [whole(), whole(), whole()])
    const none = said("none")
    const newer = said("newer", [whole(), whole(), whole(), whole()])
    const last = said("last", [whole(), whole()])
    const turnId = call("t", last.id)
    const { fields, rest } = given(turnId)
    expect(
      fields.unanswered.map((u: { pictures?: string[] }) => u.pictures)
    ).toEqual([old.pictures, undefined, newer.pictures])
    expect(none.pictures).toEqual([])
    expect(rest.filter((r) => typeof r === "string")).toEqual([
      "last",
      ...[...last.pictures, ...newer.pictures, ...old.pictures.slice(0, 2)].map(
        (id) => `Picture ${id}:`
      ),
    ])
    expect(given(turnId)).toEqual({ fields, rest })
  })

  it("shows the ids in look_back", () => {
    const m = said("look", [whole(), whole()])
    expect([...messagesBefore(t.db, "c", "UTC")][0].pictures).toEqual(
      m.pictures
    )
  })
})

describe("one picture (D87)", () => {
  it("is found in its own chat only, by the whole of its number", () => {
    for (let i = 0; i < 17; i++)
      said("x", [whole(`P${i}`)], i % 2 ? "other" : "c")
    const own = pictureOf(t.db, "c", "17")!
    expect(own.type).toBe("image/png")
    expect(own.data.includes("P16")).toBe(true)
    const copy = pictureOf(t.db, "c", "17", true)!
    expect(copy.type).toBe("image/jpeg")
    expect(copy.data.includes("SMALL")).toBe(true)
    expect(pictureOf(t.db, "other", "2")).not.toBeNull()
    for (const id of [
      ...["2", "18", "17abc", "017", "17.0", " 17", "17\n", "+17", "-17"],
      ...["0x11", "1.7e1", "", "0", "undefined", "99999999999999999999"],
    ])
      expect(pictureOf(t.db, "c", id), id).toBeNull()
  })

  it("never has the number of a deleted one", () => {
    said("x", [whole()], "other")
    t.db.delete(subject).run()
    expect(t.db.select().from(picture).all()).toEqual([])
    t.db
      .insert(subject)
      .values({ id: "c", createdAt: 0, lastWorkedAt: 0 })
      .run()
    t.db
      .insert(lesson)
      .values({
        id: "c",
        subjectId: "c",
        number: 1,
        sessionId: "c",
        createdAt: 0,
      })
      .run()
    expect(said("y", [whole()]).pictures).toEqual(["2"])
  })
})
