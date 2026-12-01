// npm run builder:eval   (tasks T006)
//
// Runs the shared builder against fixture courses with a scripted model:
// passing and failing builds, scoped fixes and replay. Exits 1 if any
// scenario fails. Uses no plan usage and no network.

import { runScenario, SCENARIOS } from "./lib/builder-eval"

let failed = 0
for (const s of SCENARIOS) {
  const r = await runScenario(s)
  if (!r.ok) failed += 1
  const outcome = r.reason ? `${r.state}: ${r.reason}` : r.state
  console.log(
    `${r.ok ? "pass" : "FAIL"}  ${r.name}\n      ${outcome} · ${r.steps} steps · ${r.modelRequests} model requests`
  )
  for (const f of r.failures) console.log(`      - ${f}`)
}
console.log(
  `\n${SCENARIOS.length - failed} of ${SCENARIOS.length} scenarios passed`
)
process.exitCode = failed ? 1 : 0
