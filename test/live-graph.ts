import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"

import ts from "typescript"

// The live part of the source: every file reachable from an entry of the app
// by an import (v2 D135). A file that nothing live imports is T012's to remove
// and is not read for the words Plato shows. Imports are read from the syntax:
// static, `export ... from`, `await import("...")` and `next/dynamic` alike.

/** Next's own file names under `app/`. */
export const CONVENTION = new Set([
  "page",
  "layout",
  "route",
  "not-found",
  "error",
  "global-error",
  "loading",
  "template",
  "default",
])
const EXT = /\.(ts|tsx)$/

/** What stands in for the disk: a path to the text a test wants it to hold. */
export type Overrides = ReadonlyMap<string, string>

export interface Live {
  root: string
  /** Path from the root, to the file's text. */
  files: Map<string, string>
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

/**
 * Every file Next serves from: its convention files, and the server actions.
 * With `startup`, also the files the server runs before it answers.
 */
export function entryFiles(root: string, startup = true): string[] {
  const entries: string[] = []
  for (const p of walk(join(root, "app"))) {
    const m = /(?:^|\/)([^/]+)\.(ts|tsx)$/.exec(p)
    if (!m || /\.test\./.test(p)) continue
    if (CONVENTION.has(m[1]) || /\/app\/actions\/[^/]+\.ts$/.test(p))
      entries.push(p)
  }
  for (const f of startup ? ["instrumentation.ts", "proxy.ts"] : ["proxy.ts"])
    if (existsSync(join(root, f))) entries.push(join(root, f))
  return entries.map((p) => relative(root, p))
}

function compilerOptions(root: string): ts.CompilerOptions {
  const read = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile)
  return ts.parseJsonConfigFileContent(read.config, ts.sys, root).options
}

/** The specifiers a file imports, by its syntax. */
export function importsOf(path: string, text: string): string[] {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const out: string[] = []
  const visit = (n: ts.Node) => {
    if (
      (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) &&
      n.moduleSpecifier &&
      ts.isStringLiteral(n.moduleSpecifier)
    )
      out.push(n.moduleSpecifier.text)
    else if (
      ts.isCallExpression(n) &&
      n.expression.kind === ts.SyntaxKind.ImportKeyword &&
      n.arguments[0] &&
      ts.isStringLiteralLike(n.arguments[0])
    )
      out.push(n.arguments[0].text)
    ts.forEachChild(n, visit)
  }
  visit(source)
  return out
}

/** The live files, from every entry, with `overrides` read in place of the disk. */
export function liveFiles(
  root: string,
  overrides: Overrides = new Map(),
  startup = true
): Live {
  const options = compilerOptions(root)
  const abs = (p: string) => resolve(root, p)
  const host: ts.ModuleResolutionHost = {
    fileExists: (f) => overrides.has(relative(root, f)) || ts.sys.fileExists(f),
    readFile: (f) => overrides.get(relative(root, f)) ?? ts.sys.readFile(f),
  }
  const files = new Map<string, string>()
  const todo = entryFiles(root, startup)
  while (todo.length) {
    const p = todo.pop()!
    if (files.has(p)) continue
    const text = overrides.get(p) ?? readFileSync(abs(p), "utf8")
    files.set(p, text)
    if (!EXT.test(p)) continue
    for (const spec of importsOf(p, text)) {
      const r = ts.resolveModuleName(spec, abs(p), options, host).resolvedModule
      if (!r || r.isExternalLibraryImport) continue
      const rel = relative(root, r.resolvedFileName)
      if (rel.startsWith("..") || rel.includes("node_modules")) continue
      if (EXT.test(rel) && !files.has(rel)) todo.push(rel)
    }
  }
  return { root, files }
}

export interface Shown {
  file: string
  line: number
  text: string
}

const CODE_ATTRIBUTES = new Set([
  "className",
  "class",
  "key",
  "type",
  "variant",
  "size",
  "role",
  "htmlFor",
  "id",
  "name",
  "slot",
  "side",
  "align",
  "target",
  "rel",
  "autoComplete",
  "inputMode",
  "viewBox",
  "d",
  "fill",
  "stroke",
])

/**
 * Every string a file can put in front of the learner or its log: string
 * literals, the parts of a template, and the text of JSX. Not an import path,
 * a type's literal, a property's name, nor an attribute that only styles or
 * names.
 */
export function stringsOf(path: string, text: string): Shown[] {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const out: Shown[] = []
  const add = (n: ts.Node, value: string) => {
    if (!value.trim()) return
    const line = source.getLineAndCharacterOfPosition(n.getStart(source)).line
    out.push({ file: path, line: line + 1, text: value })
  }
  const visit = (n: ts.Node) => {
    const parent = n.parent
    const skip =
      parent &&
      (ts.isImportDeclaration(parent) ||
        ts.isExportDeclaration(parent) ||
        ts.isLiteralTypeNode(parent) ||
        ts.isExternalModuleReference(parent) ||
        (ts.isPropertyAssignment(parent) && parent.name === n) ||
        (ts.isCallExpression(parent) &&
          parent.expression.kind === ts.SyntaxKind.ImportKeyword) ||
        (ts.isJsxAttribute(parent) &&
          (CODE_ATTRIBUTES.has(parent.name.getText(source)) ||
            parent.name.getText(source).startsWith("data-"))))
    if (!skip) {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n))
        add(n, n.text)
      else if (
        ts.isTemplateHead(n) ||
        ts.isTemplateMiddle(n) ||
        ts.isTemplateTail(n)
      )
        add(n, n.text)
      else if (ts.isJsxText(n)) add(n, n.text)
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return out
}

/** The string literals of a Swift file, with its comments left out. */
export function swiftStrings(path: string, text: string): Shown[] {
  const out: Shown[] = []
  let line = 1
  let i = 0
  while (i < text.length) {
    const c = text[i]
    const two = text.slice(i, i + 2)
    if (c === "\n") {
      line++
      i++
    } else if (two === "//") {
      while (i < text.length && text[i] !== "\n") i++
    } else if (two === "/*") {
      i += 2
      while (i < text.length && text.slice(i, i + 2) !== "*/") {
        if (text[i] === "\n") line++
        i++
      }
      i += 2
    } else if (c === '"') {
      const triple = text.slice(i, i + 3) === '"""'
      const start = line
      i += triple ? 3 : 1
      let value = ""
      while (i < text.length) {
        if (text[i] === "\\") {
          value += text.slice(i, i + 2)
          i += 2
        } else if (triple ? text.slice(i, i + 3) === '"""' : text[i] === '"') {
          i += triple ? 3 : 1
          break
        } else {
          if (text[i] === "\n") line++
          value += text[i++]
        }
      }
      if (value.trim()) out.push({ file: path, line: start, text: value })
    } else i++
  }
  return out
}

/** The Swift files of the phone app. */
export function swiftFiles(root: string): string[] {
  const dir = join(root, "ios", "Plato")
  return existsSync(dir)
    ? walk(dir)
        .filter((p) => p.endsWith(".swift"))
        .map((p) => relative(root, p))
    : []
}
