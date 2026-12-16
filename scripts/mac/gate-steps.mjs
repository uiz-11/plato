#!/usr/bin/env node
// T004 N3: releases a held fixture build one step at a time while a person
// watches a phone. Usage: PLATO_PASSCODE=<test passcode> node gate-steps.mjs
// <base url> [<held task name>, "*" for every task, the default]. Test hooks only (/api/test/builder-gate), so
// it only works against a test copy. At least STEPS (5) steps, each released
// by Return, at least GAP_MS (3000) after the last, each answered y; an n, or
// no answer within ANSWER_MS (30000), fails: it writes the step number and
// the time, stops, and does not ask again. Exit 0 only if every answer was y.
import { createInterface } from "node:readline"

const base = process.argv[2]
const held = process.argv[3] ?? "*"
const passcode = process.env.PLATO_PASSCODE
const STEPS = Number(process.env.GATE_STEPS ?? 5)
const GAP_MS = Number(process.env.GATE_GAP_MS ?? 3000)
const ANSWER_MS = Number(process.env.GATE_ANSWER_MS ?? 30000)
if (!base || !passcode) {
  console.error(
    "usage: PLATO_PASSCODE=<passcode> node gate-steps.mjs <base url> [<task>]"
  )
  process.exit(2)
}

const post = async (body) => {
  const response = await fetch(new URL("/api/test/builder-gate", base), {
    method: "POST",
    headers: {
      authorization: `Bearer ${passcode}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`builder-gate answered ${response.status}`)
  return response.json()
}

const WAIT_MS = Number(process.env.GATE_WAIT_MS ?? 60000)
const get = async () => {
  const response = await fetch(new URL("/api/test/builder-gate", base), {
    headers: { authorization: `Bearer ${passcode}` },
  })
  if (!response.ok) throw new Error(`builder-gate answered ${response.status}`)
  return response.json()
}
// A step is worth releasing only when a call waits at the gate: otherwise
// the release lets nothing go and the page has nothing new to show.
const heldCall = async () => {
  const until = Date.now() + WAIT_MS
  while (Date.now() < until) {
    if ((await get()).held >= 1) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}

const lines = createInterface({ input: process.stdin })
const queue = []
const waiting = []
lines.on("line", (line) => {
  const next = waiting.shift()
  if (next) next(line)
  else queue.push(line)
})
const line = (timeoutMs) =>
  new Promise((resolve) => {
    if (queue.length) return resolve(queue.shift())
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            waiting.splice(waiting.indexOf(resolve), 1)
            resolve(null)
          }, timeoutMs)
    waiting.push((value) => {
      clearTimeout(timer)
      resolve(value)
    })
  })

let failed = false
try {
  await post({ hold: held })
  let last = 0
  for (let step = 1; step <= STEPS; step++) {
    process.stdout.write(`Step ${step}: press Return to release it. `)
    await line()
    const wait = last + GAP_MS - Date.now()
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    if (!(await heldCall())) {
      console.log(
        `\nN3 failed at step ${step}, ${new Date().toISOString()}: no call was held within ${WAIT_MS / 1000} s.`
      )
      failed = true
      break
    }
    await post({ release: true })
    last = Date.now()
    console.log(`Step ${step} released.`)
    process.stdout.write("Does the phone show it? y/n ")
    const answer = await line(ANSWER_MS)
    if (answer?.trim().toLowerCase() !== "y") {
      console.log(
        `\nN3 failed at step ${step}, ${new Date().toISOString()}: ${
          answer === null ? "no answer" : `answered ${JSON.stringify(answer)}`
        }.`
      )
      failed = true
      break
    }
  }
  if (!failed) console.log(`N3 passed: ${STEPS} steps, each answered y.`)
} finally {
  await post({ hold: null, release: true }).catch(() => {})
  lines.close()
}
process.exit(failed ? 1 : 0)
