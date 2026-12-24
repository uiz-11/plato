// Blocks of code for v3 T005's test page and its browser test.

const fence = (lang: string, code: string) => `\`\`\`${lang}\n${code}\n\`\`\``

/** A line wider than a 320 px phone, with every colour in it. */
export const WIDE =
  'let message: String = String::from("a line that is much wider than a phone"); // and a comment'

export const RUST = `    // indented from the start\nfn main() {\n\tlet x: u8 = 4; // four\n    let s = "hi";\n}\n\n${WIDE}`

/** Each grammar's sample holds something it colours. */
export const LANGUAGE_SAMPLES: Record<string, string> = {
  rust: "let x = 1;",
  python: "def f():\n    return 1",
  javascript: "const a = 1",
  typescript: "const a: number = 1",
  java: "int a = 1;",
  kotlin: "val a = 1",
  swift: "let a = 1",
  c: "int a = 1;",
  cpp: "int a = 1;",
  cs: "int a = 1;",
  go: "var a = 1",
  ruby: "a = 1",
  php: "<?php $a = 1;",
  sql: "SELECT 1",
  html: '<a href="x">y</a>',
  css: "a { margin: 1px; }",
  json: '{"a": 1}',
  yaml: "a: 1",
  toml: "a = 1",
  markdown: "> quoted",
  bash: "echo 'a'",
  shell: "$ echo 'a'",
}

export const CODE_SAMPLES = [
  { id: "wide", markdown: fence("rust", RUST) },
  { id: "plain", markdown: fence("", "no language here") },
  { id: "unknown", markdown: fence("mermaid", "graph TD") },
  // A variable inside a string, and a class's name.
  { id: "parts", markdown: fence("js", "class Box {}\nconst s = `a ${b}`") },
  ...Object.entries(LANGUAGE_SAMPLES).map(([name, code]) => ({
    id: `lang-${name}`,
    markdown: fence(name, code),
  })),
]
