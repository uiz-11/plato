// The languages a chat's code block may name (v3 wireframes C; T005 D82).
// Framework-free.

export interface CodeLanguage {
  /** What the bar shows; `null` for Terminal, the one name that is translated. */
  label: string | null
  /** The highlight.js grammar that colours it. */
  grammar: string
}

const lang = (label: string, grammar: string): CodeLanguage => ({
  label,
  grammar,
})
const terminal = (grammar: string): CodeLanguage => ({ label: null, grammar })

const NAMES = new Map<string, CodeLanguage>()
for (const [names, language] of [
  [["rust"], lang("Rust", "rust")],
  [["python", "py"], lang("Python", "python")],
  [["javascript", "js", "jsx"], lang("JavaScript", "javascript")],
  [["typescript", "ts", "tsx"], lang("TypeScript", "typescript")],
  [["java"], lang("Java", "java")],
  [["kotlin"], lang("Kotlin", "kotlin")],
  [["swift"], lang("Swift", "swift")],
  [["c"], lang("C", "c")],
  [["c++", "cpp"], lang("C++", "cpp")],
  [["c#", "cs", "csharp"], lang("C#", "csharp")],
  [["go"], lang("Go", "go")],
  [["ruby"], lang("Ruby", "ruby")],
  [["php"], lang("PHP", "php")],
  [["sql"], lang("SQL", "sql")],
  [["html"], lang("HTML", "xml")],
  [["css"], lang("CSS", "css")],
  [["json"], lang("JSON", "json")],
  [["yaml", "yml"], lang("YAML", "yaml")],
  [["toml"], lang("TOML", "ini")],
  [["markdown", "md"], lang("Markdown", "markdown")],
  [["bash", "sh", "zsh"], terminal("bash")],
  [["shell", "console"], terminal("shell")],
] as const)
  for (const name of names) NAMES.set(name, language)

/** The language a block names, in any case; `null` for none or one not listed. */
export function codeLanguage(name: string | undefined): CodeLanguage | null {
  return (name && NAMES.get(name.toLowerCase())) || null
}
