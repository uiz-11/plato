// Copies the static assets beside the standalone server, which does not copy
// them itself (next.config `output: 'standalone'`), and bundles the server's
// end of `chatgpt:connect` so the image runs it with plain `node` (T013).
// Run after `next build`.
import { cpSync, existsSync } from "node:fs"

import { build } from "esbuild"

const out = ".next/standalone"
if (!existsSync(out)) {
  console.error(`${out} is missing: run \`next build\` first`)
  process.exit(1)
}
cpSync("public", `${out}/public`, { recursive: true })
cpSync(".next/static", `${out}/.next/static`, { recursive: true })

await build({
  entryPoints: ["scripts/chatgpt-import.ts"],
  outfile: `${out}/scripts/chatgpt-import.mjs`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // `server-only` is empty under this condition, as for the server itself.
  conditions: ["react-server"],
  // The standalone output's own copy, with its native binding.
  external: ["better-sqlite3"],
  // Bundled CommonJS dependencies may call `require`.
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
  logLevel: "warning",
})
