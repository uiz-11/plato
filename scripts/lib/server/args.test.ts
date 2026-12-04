import { describe, expect, it } from "vitest"

import { parse } from "./args"

// `npm run server` arguments (tasks T001; spec FR-001, FR-017).

describe("parse", () => {
  it("reads each command, here or with --host", () => {
    expect(parse(["deploy"])).toEqual({ args: ["deploy"] })
    expect(parse(["deploy", "0123abc", "--host", "me@home"])).toEqual({
      host: "me@home",
      args: ["deploy", "0123abc"],
    })
    expect(parse(["--host", "home", "set", "time-zone"])).toEqual({
      host: "home",
      args: ["set", "time-zone"],
    })
    expect(parse(["status"])).toEqual({ args: ["status"] })
    expect(parse(["deploy", "ABC1234"])).toEqual({
      args: ["deploy", "abc1234"],
    })
  })

  it("takes no values, so no secret can be an argument", () => {
    expect(parse(["set", "passcode", "hunter2-and-more-chars"])).toBeNull()
    expect(parse(["set", "PLATO_PASSCODE=x"])).toBeNull()
    expect(parse(["set"])).toBeNull()
  })

  it("refuses anything else", () => {
    for (const argv of [
      [],
      ["deploy", "main"],
      ["deploy", "abc12"],
      ["status", "now"],
      ["status", "--host"],
      ["status", "--host", "a", "--host", "b"],
      ["status", "--verbose"],
      ["rollback"],
    ])
      expect(parse(argv)).toBeNull()
  })
})
