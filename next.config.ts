import type { NextConfig } from "next"

// The display check's preview (plan: In-app publication) loads nothing from
// outside the app. Next's own inline scripts and styles need 'unsafe-inline',
// and its dev server needs eval.
const previewPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ")

const nextConfig: NextConfig = {
  output: "standalone",
  async headers() {
    return [
      {
        source: "/dev/preview/:path*",
        headers: [
          { key: "Content-Security-Policy", value: previewPolicy },
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Robots-Tag", value: "noindex" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ]
  },
  // Content and migrations are read from disk at request time and at start-up,
  // so the tracer cannot see them. The globs name only what the app loads:
  // pipeline evidence in `_audit/` must stay out of the image (§5.1), and
  // `outputFileTracingExcludes` does not remove files added here.
  outputFileTracingIncludes: {
    "/*": [
      "./tutor/*.md",
      "./content/*.json",
      "./content/courses/*/course.yaml",
      "./content/courses/*/lessons/**",
      "./content/courses/*/assets/**",
      "./lib/db/migrations/**",
      // The display check's browser driver reads its own data files.
      "./node_modules/playwright-core/**",
    ],
  },
}

export default nextConfig
