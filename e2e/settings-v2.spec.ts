import { mkdirSync, rmSync, writeFileSync } from "node:fs"

import Database from "better-sqlite3"
import { expect, test, type Page } from "@playwright/test"

import { fakeChatGPTURL } from "./auth"
import { Seed } from "./seed"

// Settings in v2 (T009; wireframes F and S1 to S8; decisions D50 to D61):
// the two tabs, the two boxes and Save, and the Connections tab. Reached by
// address only: nothing links to Preferences until T011.

const PREFS = "/settings/preferences"
const CONN = "/settings/connections"
const LEARNER = "What your tutor knows about you"
const NOTES = "How your tutor teaches you"
const EMPTY =
  "Your tutor writes this after your first lesson. You can write here too."

/** The tutor's side, written by the test (what the worker's update does). */
function tutorWrites(kind: "learner" | "notes", text: string) {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.pragma("busy_timeout = 5000")
  db.prepare(
    "UPDATE tutor_memory SET text = ?, updated_at = ? WHERE kind = ?"
  ).run(text, Date.now(), kind)
  db.close()
}
function stored(kind: "learner" | "notes"): string {
  const db = new Database(process.env.PLATO_E2E_DB_PATH!, { readonly: true })
  const r = db
    .prepare("SELECT text FROM tutor_memory WHERE kind = ?")
    .pluck()
    .get(kind) as string
  db.close()
  return r
}

test.beforeEach(async () => {
  const seed = new Seed().reset()
  seed.close()
  const db = new Database(process.env.PLATO_E2E_DB_PATH!)
  db.exec(
    "UPDATE tutor_memory SET text = '', tutor_lines = '[]', updated_at = 0"
  )
  db.close()
  await fetch(fakeChatGPTURL, {
    method: "POST",
    body: JSON.stringify({ reset: true }),
  })
})

const learner = (page: Page) => page.getByLabel(LEARNER)
const notes = (page: Page) => page.getByLabel(NOTES)
const save = (page: Page) => page.getByRole("button", { name: "Save" })
const line = (page: Page, box: "learner" | "notes") =>
  page.locator(`#preferences-${box}-over`)

test.describe("Preferences", () => {
  test("an empty box shows the grey line, and Save is off until something changes @phone", async ({
    page,
  }) => {
    await page.goto(PREFS)
    for (const box of [learner(page), notes(page)]) {
      await expect(box).toHaveValue("")
      await expect(box).toHaveAttribute("placeholder", EMPTY)
    }
    await expect(save(page)).toBeDisabled()
    // Neither a focus nor a blur writes the grey text into the box.
    await learner(page).focus()
    await notes(page).focus()
    await expect(learner(page)).toHaveValue("")
    await expect(save(page)).toBeDisabled()
  })

  test("Save is on when changed, off when saved with Saved beside it, and Saved goes at the next change", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await learner(page).fill("I write front-end code.")
    await expect(save(page)).toBeEnabled()
    // One Save for both boxes.
    await notes(page).fill("Start from the problem it solves.")
    await save(page).click()
    await expect(page.getByRole("status")).toHaveText("Saved")
    await expect(save(page)).toBeDisabled()
    expect(stored("learner")).toBe("I write front-end code.")
    expect(stored("notes")).toBe("Start from the problem it solves.")
    await learner(page).press("End")
    await learner(page).pressSequentially("!")
    await expect(page.getByRole("status")).toHaveText("")
    await expect(save(page)).toBeEnabled()
    // A change put back is not a change.
    await page.keyboard.press("Backspace")
    await expect(save(page)).toBeDisabled()
  })

  test("a failed save keeps Save on and the text, and says so", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await learner(page).fill("kept")
    await page.route("**/settings/preferences", (r) =>
      r.request().method() === "POST" ? r.abort() : r.continue()
    )
    await save(page).click()
    await expect(page.getByRole("status")).toHaveText(
      "Couldn't save. Try again."
    )
    await expect(save(page)).toBeEnabled()
    await expect(learner(page)).toHaveValue("kept")
    expect(stored("learner")).toBe("")
    await page.unroute("**/settings/preferences")
    await save(page).click()
    await expect(page.getByRole("status")).toHaveText("Saved")
    expect(stored("learner")).toBe("kept")
  })

  test("unsaved text is still there after changing tabs and back, and gone after a reload", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await learner(page).fill("not saved")
    await page.getByRole("link", { name: "Connections" }).click()
    await expect(page).toHaveURL(CONN)
    await page.getByRole("link", { name: "Preferences" }).click()
    await expect(page).toHaveURL(PREFS)
    await expect(learner(page)).toHaveValue("not saved")
    await expect(save(page)).toBeEnabled()
    // Each tab has its own address, so a reload stays on it, with the saved text.
    await page.reload()
    await expect(page).toHaveURL(PREFS)
    await expect(learner(page)).toHaveValue("")
  })

  test("the boxes grow with their text, with no scrollbar and no sideways scroll @phone", async ({
    page,
  }) => {
    await page.goto(PREFS)
    const box = learner(page)
    const before = (await box.boundingBox())!.height
    await box.fill(Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n"))
    const after = await box.evaluate((e) => ({
      h: e.getBoundingClientRect().height,
      scroll: e.scrollHeight,
      client: e.clientHeight,
    }))
    expect(after.h).toBeGreaterThan(before + 200)
    expect(after.scroll).toBeLessThanOrEqual(after.client)
    const sideways = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    )
    expect(sideways).toBe(false)
  })

  test("a box fits its text again when the window gets narrower", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto(PREFS)
    const box = learner(page)
    await box.fill("word ".repeat(400))
    const fits = () =>
      box.evaluate((e) => ({ scroll: e.scrollHeight, client: e.clientHeight }))
    const wide = await fits()
    expect(wide.scroll).toBeLessThanOrEqual(wide.client)
    await page.setViewportSize({ width: 390, height: 844 })
    // Narrower, the lines wrap more: the box grew with them and still shows all of it.
    await expect
      .poll(async () => (await fits()).client)
      .toBeGreaterThan(wide.client + 100)
    const narrow = await fits()
    expect(narrow.scroll).toBeLessThanOrEqual(narrow.client)
  })

  test("saving one box keeps what the tutor wrote meanwhile in the other", async ({
    page,
  }) => {
    tutorWrites("learner", "")
    tutorWrites("notes", "")
    await page.goto(PREFS)
    tutorWrites("learner", "TUTOR-MARK prefers examples")
    await notes(page).fill("Short steps")
    await save(page).click()
    await expect(page.getByText("Saved", { exact: true })).toBeVisible()
    expect(stored("notes")).toBe("Short steps")
    expect(stored("learner")).toBe("TUTOR-MARK prefers examples")
  })

  test("after a save, going to another page and Back shows what was saved", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await learner(page).fill("BACK-MARK likes tea")
    await save(page).click()
    await expect(page.getByText("Saved", { exact: true })).toBeVisible()
    await page.getByRole("link", { name: "Library" }).first().click()
    await expect(page).toHaveURL(/\/library/)
    await page.goBack()
    await expect(page).toHaveURL(PREFS)
    await expect(learner(page)).toHaveValue("BACK-MARK likes tea")
    await expect(save(page)).toBeDisabled()
  })

  test("Save with the session expired goes to unlock, not to Couldn't save", async ({
    page,
    context,
  }) => {
    await page.goto(PREFS)
    await learner(page).fill("Likes tea")
    await context.clearCookies()
    await page.getByRole("button", { name: "Save" }).click()
    await expect(page).toHaveURL(/\/unlock/)
  })
})

/** Text of `n` copies of `unit`, put in a box the given way. */
async function put(
  page: Page,
  box: "learner" | "notes",
  way: "typed" | "pasted" | "ime",
  text: string
) {
  const el = box === "learner" ? learner(page) : notes(page)
  await el.fill("")
  await el.focus()
  if (way === "pasted") {
    await page.keyboard.insertText(text)
  } else if (way === "typed") {
    // Typed for a short text; the long ones are typed as one burst of keys.
    await el.pressSequentially(text, { delay: 0 })
  } else {
    // A Chinese keyboard: the last character comes through a composition.
    const cdp = await page.context().newCDPSession(page)
    const chars = Array.from(text)
    const last = chars.pop()!
    if (chars.length) await page.keyboard.insertText(chars.join(""))
    await cdp.send("Input.imeSetComposition", {
      text: "ni",
      selectionStart: 2,
      selectionEnd: 2,
    })
    await cdp.send("Input.insertText", { text: last })
    await cdp.detach()
  }
}

test.describe("Too long", () => {
  const limit = (unit: string, n: number) => unit.repeat(n)
  const cases: [string, string][] = [
    ["a letter", "a"],
    ["懂", "懂"],
    ["𠮷", "𠮷"],
    ["a line break", "\n"],
  ]
  for (const [name, unit] of cases) {
    for (const way of ["pasted", "ime"] as const) {
      test(`${name}, ${way}: 2,000 are saved and 2,001 are not`, async ({
        page,
      }) => {
        await page.goto(PREFS)
        await put(page, "learner", way, limit(unit, 2001))
        await save(page).click()
        await expect(line(page, "learner")).toHaveText(
          "Too long by 1 character. Shorten it to save."
        )
        expect(stored("learner")).toBe("")
        await learner(page).press("Backspace")
        await expect(line(page, "learner")).toHaveCount(0)
        await save(page).click()
        await expect(page.getByRole("status")).toHaveText("Saved")
        expect(Array.from(stored("learner")).length).toBe(2000)
      })
    }
  }
  test("typed, with a key at a time, 2,000 are saved and 2,001 are not", async ({
    page,
  }) => {
    test.setTimeout(90_000)
    await page.goto(PREFS)
    await put(page, "notes", "typed", "b".repeat(2001))
    await save(page).click()
    await expect(line(page, "notes")).toHaveText(
      "Too long by 1 character. Shorten it to save."
    )
    expect(stored("notes")).toBe("")
  })
  for (const last of ["𠮷", "😀"]) {
    test(`with ${last} as the last character, the box's count and the server's agree at 2,000 and 2,001`, async ({
      page,
    }) => {
      await page.goto(PREFS)
      await put(page, "learner", "ime", "a".repeat(2000) + last)
      await save(page).click()
      await expect(line(page, "learner")).toHaveText(
        "Too long by 1 character. Shorten it to save."
      )
      await put(page, "learner", "ime", "a".repeat(1999) + last)
      await expect(line(page, "learner")).toHaveCount(0)
      await save(page).click()
      await expect(page.getByRole("status")).toHaveText("Saved")
      expect(stored("learner")).toBe("a".repeat(1999) + last)
    })
  }

  test("the line, its place, its number while shortening, and both boxes keeping their text @phone", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await put(page, "learner", "pasted", "a".repeat(2143))
    await notes(page).fill("short")
    await save(page).click()
    const l = line(page, "learner")
    await expect(l).toHaveText(
      "Too long by 143 characters. Shorten it to save."
    )
    // Nothing is saved, not even the box that fits, and no text is lost.
    expect(stored("learner")).toBe("")
    expect(stored("notes")).toBe("")
    await expect(learner(page)).toHaveValue("a".repeat(2143))
    await expect(notes(page)).toHaveValue("short")
    await expect(save(page)).toBeEnabled()
    // 14 px type, 6 px below the box; the cursor is in the box.
    const geo = await page.evaluate(() => {
      const box = document.getElementById("preferences-learner")!
      const ln = document.getElementById("preferences-learner-over")!
      return {
        gap:
          ln.getBoundingClientRect().top - box.getBoundingClientRect().bottom,
        size: getComputedStyle(ln).fontSize,
        focused: document.activeElement === box,
      }
    })
    expect(geo.gap).toBeCloseTo(6, 0)
    expect(geo.size).toBe("14px")
    expect(geo.focused).toBe(true)
    // The number follows the typing.
    await learner(page).press("Backspace")
    await expect(l).toHaveText(
      "Too long by 142 characters. Shorten it to save."
    )
    await learner(page).press("Backspace")
    await expect(l).toHaveText(
      "Too long by 141 characters. Shorten it to save."
    )
  })

  test("with both too long each has its line and the cursor is in the first; then Save saves both", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await put(page, "notes", "pasted", "n".repeat(2002))
    await put(page, "learner", "pasted", "l".repeat(2003))
    await save(page).click()
    await expect(line(page, "learner")).toHaveText(
      "Too long by 3 characters. Shorten it to save."
    )
    await expect(line(page, "notes")).toHaveText(
      "Too long by 2 characters. Shorten it to save."
    )
    await expect(learner(page)).toBeFocused()
    await learner(page).press("Backspace")
    await learner(page).press("Backspace")
    await learner(page).press("Backspace")
    await expect(line(page, "learner")).toHaveCount(0)
    await expect(line(page, "notes")).toHaveCount(1)
    // The one that fits does not bring the other back; the other is saved with it only when it fits.
    await save(page).click()
    await expect(line(page, "notes")).toHaveText(
      "Too long by 2 characters. Shorten it to save."
    )
    expect(stored("learner")).toBe("")
    await notes(page).press("Backspace")
    await notes(page).press("Backspace")
    await save(page).click()
    await expect(page.getByRole("status")).toHaveText("Saved")
    expect(Array.from(stored("learner")).length).toBe(2000)
    expect(Array.from(stored("notes")).length).toBe(2000)
  })
})

test.describe("The tutor's update", () => {
  test("never changes a box the learner has open, changed or not; the learner's save wins", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await notes(page).fill("my own change")
    await learner(page).focus()
    tutorWrites("learner", "tutor wrote this")
    tutorWrites("notes", "tutor wrote notes")
    // Focused and unchanged, changed and unfocused: neither box moves, also after a wait.
    await page.waitForTimeout(1500)
    await expect(learner(page)).toHaveValue("")
    await expect(notes(page)).toHaveValue("my own change")
    // Going to Connections and back does not bring the update in either.
    await page.getByRole("link", { name: "Connections" }).click()
    await page.getByRole("link", { name: "Preferences" }).click()
    await expect(learner(page)).toHaveValue("")
    await expect(notes(page)).toHaveValue("my own change")
    // A reload shows the server's text.
    await page.reload()
    await expect(learner(page)).toHaveValue("tutor wrote this")
    // What the learner saves replaces the update.
    await learner(page).fill("what I wrote")
    await save(page).click()
    await expect(page.getByRole("status")).toHaveText("Saved")
    expect(stored("learner")).toBe("what I wrote")
  })

  test("typing during a save stays in the box, and the refresh after it does not replace it", async ({
    page,
  }) => {
    await page.goto(PREFS)
    await learner(page).fill("first")
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    await page.route("**/settings/preferences", async (route) => {
      if (route.request().method() === "POST") await held
      await route.continue()
    })
    await save(page).click()
    await expect(save(page)).toBeDisabled()
    await learner(page).press("End")
    await learner(page).pressSequentially(" and more")
    release()
    await expect(learner(page)).toHaveValue("first and more")
    // Not "Saved": the box has changed since what was sent; Save is on again.
    await expect(save(page)).toBeEnabled()
    await expect(page.getByRole("status")).toHaveText("")
    expect(stored("learner")).toBe("first")
    await page.unroute("**/settings/preferences")
    await save(page).click()
    await expect(page.getByRole("status")).toHaveText("Saved")
    expect(stored("learner")).toBe("first and more")
  })
})

test.describe("Connections", () => {
  const card = (page: Page) => page.getByRole("region", { name: "Connections" })
  const states = [
    ["connected", "Connected"],
    ["not_connected", "Not connected"],
    ["plan_usage_off", "Plan usage off"],
    ["needs_reconnecting", "Needs reconnecting"],
    ["not_eligible", "Not eligible"],
  ] as const

  async function register(state: (typeof states)[number][0]) {
    const seed = new Seed().reset()
    if (state !== "not_connected") {
      // A saved account in the state, through the fake provider's own sign-in
      // would need a trip; the table is written as the other specs do.
      const db = new Database(process.env.PLATO_E2E_DB_PATH!)
      const id = "22222222-2222-4222-8222-222222222222"
      const t = Date.now()
      const reg = {
        connected: ["ready", 1],
        plan_usage_off: ["ready", 0],
        needs_reconnecting: ["needs_reconnecting", 1],
        not_eligible: ["not_eligible", 1],
      }[state]
      db.prepare(
        `INSERT INTO chatgpt_registration (id, client_id, subject, email, name, state, plan_usage, created_at, updated_at)
         VALUES (?, 'oaiapp_t', 'sub', 'sam@example.com', 'Sam', ?, ?, ?, ?)`
      ).run(id, reg[0], reg[1], t, t)
      db.prepare(
        "UPDATE chatgpt_connection SET active_registration_id = ?"
      ).run(id)
      db.close()
      const dir = `${process.env.PLATO_E2E_DB_PATH}.credentials`
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(
        `${dir}/${id}.json`,
        JSON.stringify({
          issuer: "https://auth.openai.com",
          subject: "sub",
          email: "sam@example.com",
          client_id: "oaiapp_t",
          ext_agent_host_id: "urn:uuid:00000000-0000-4000-8000-000000000000",
          id_token: null,
          access_token: "a",
          refresh_token: "r",
          token_type: "Bearer",
          expires_in: 3600,
          scopes: [],
          saved_at: new Date().toISOString(),
          earliest_refresh_at: null,
        }),
        { mode: 0o600 }
      )
    }
    seed.close()
  }

  test("the tab shows the card with no plan line and no small heading, and Preferences beside it", async ({
    page,
  }) => {
    await register("connected")
    await page.goto(CONN)
    await expect(card(page)).toContainText("sam@example.com")
    await expect(page.getByText("Using ChatGPT plan")).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Preferences" })).toBeVisible()
    await expect(
      page.getByRole("link", { name: "Connections" })
    ).toHaveAttribute("aria-current", "page")
    // Manage usage is in the ⋯ menu (S1).
    await page.getByRole("button", { name: "ChatGPT actions" }).click()
    await expect(
      page.getByRole("menuitem", { name: /Manage usage/ })
    ).toBeVisible()
  })

  const words: Record<string, RegExp | null> = {
    not_connected: /Connect to learn with your ChatGPT plan/,
    plan_usage_off: /Plan usage is off\. Allow it in ChatGPT to continue\./,
    needs_reconnecting:
      /ChatGPT no longer accepts this account's session\. Reconnect to continue\./,
    not_eligible: null,
    connected: null,
  }
  for (const [state, label] of states) {
    test(`${label}: the state's words, and the menu has the same items`, async ({
      page,
    }) => {
      await register(state)
      await page.goto(CONN)
      await expect(
        card(page).locator("[data-slot=connection-status]")
      ).toContainText(label)
      const w = words[state]
      if (w) await expect(card(page)).toContainText(w)
      await expect(card(page)).not.toContainText("build courses")
      await page.getByRole("button", { name: "ChatGPT actions" }).click()
      await expect(page.getByRole("menuitem").first()).toBeVisible()
      const menuItems = page.getByRole("menuitem")
      const items = await menuItems.allInnerTexts()
      const on = await menuItems.evaluateAll((els) =>
        els.map((e) => e.getAttribute("aria-disabled") !== "true")
      )
      expect(on, "the items that apply").toEqual(
        [
          ["Manage usage", ["connected"]],
          ["Switch account", ["connected", "not_eligible"]],
          ["Continue with ChatGPT", ["not_connected"]],
          ["Allow plan usage", ["plan_usage_off"]],
          ["Reconnect", ["needs_reconnecting"]],
          ["Check eligibility", ["not_eligible"]],
          [
            "Disconnect",
            [
              "connected",
              "plan_usage_off",
              "needs_reconnecting",
              "not_eligible",
            ],
          ],
        ].map(([, applies]) => (applies as string[]).includes(state))
      )
      expect(
        items.map((t) => t.replace(/\s*\(opens ChatGPT\)/, "").trim())
      ).toEqual([
        "Manage usage",
        "Switch account",
        "Continue with ChatGPT",
        "Allow plan usage",
        "Reconnect",
        "Check eligibility",
        "Disconnect",
      ])
    })
  }

  test("disconnect asks first with v2's words, and says what stays after", async ({
    page,
  }) => {
    await register("connected")
    await page.goto(CONN)
    await page.getByRole("button", { name: "ChatGPT actions" }).click()
    await page.getByRole("menuitem", { name: "Disconnect" }).click()
    const dialog = page.getByRole("alertdialog", {
      name: "Disconnect ChatGPT?",
    })
    await expect(dialog).toContainText("Your notes stay.")
    await expect(dialog).not.toContainText("courses")
    await dialog.getByRole("button", { name: "Disconnect" }).click()
    await expect(
      page.getByText(/Disconnected\. Your notes stay available\./)
    ).toBeAttached()
  })

  test("the trip to ChatGPT comes back to Connections with its message, and the query is gone", async ({
    page,
  }) => {
    new Seed().reset().close()
    await page.goto(CONN)
    await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
    await page
      .getByRole("alertdialog", { name: "You're using your ChatGPT plan" })
      .getByRole("button", { name: "Got it" })
      .click()
      .catch(() => {})
    await expect(page).toHaveURL(CONN)
    await expect(card(page).getByRole("status")).toHaveText(
      /Connected to ChatGPT\./
    )
  })

  test("a cancelled trip comes back to Connections too", async ({ page }) => {
    new Seed().reset().close()
    await fetch(fakeChatGPTURL, {
      method: "POST",
      body: JSON.stringify({ consent: "deny" }),
    })
    await page.goto(CONN)
    await page.getByRole("button", { name: /Continue with ChatGPT/ }).click()
    await expect(page).toHaveURL(CONN)
    await expect(card(page).getByRole("status")).toContainText(
      "ChatGPT sign-in was cancelled. Nothing changed."
    )
  })

  test("a return that was not remembered (a restart, or over 15 minutes) lands on v1.6's /settings, the address T011 has to keep ?chatgpt= for", async ({
    page,
  }) => {
    await page.goto("/auth/callback?state=never-started&code=x")
    // The callback is on 127.0.0.1, which has no passcode cookie here, so the
    // unlock page follows; what it keeps to return to is the address asked for.
    await expect(page).toHaveURL(/next=%2Fsettings%3Fchatgpt%3Dexpired$/)
  })

  const returned: Record<string, string> = {
    connected: "Connected to ChatGPT.",
    plan_usage_off: "Signed in. Plan usage stays off until you allow it.",
    kept: "Plan usage wasn't allowed, so your current account stays active.",
    declined: "ChatGPT sign-in was cancelled. Nothing changed.",
    different_account:
      "ChatGPT signed in a different account. To add it, choose Continue with ChatGPT.",
    expired: "That sign-in expired. Try again.",
    failed: "Couldn't connect to ChatGPT. Try again.",
  }
  for (const [result, text] of Object.entries(returned)) {
    test(`back from ChatGPT with ${result}: its message, and the address loses the query`, async ({
      page,
    }) => {
      await register("connected")
      await page.goto(`${CONN}?chatgpt=${result}`)
      await expect(card(page).getByRole("status")).toContainText(text)
      await expect(page).toHaveURL(CONN)
    })
  }
})
