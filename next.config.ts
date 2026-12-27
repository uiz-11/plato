import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  output: "standalone",
  // The migrations are read from disk at request
  // time and at start-up, so the tracer cannot see them.
  outputFileTracingIncludes: {
    "/*": ["./lib/db/migrations/**"],
  },
}

export default nextConfig
