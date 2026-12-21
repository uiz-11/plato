import ts from "typescript"

// The strings a page can show, by the syntax of a file (v2.1 D31). Five
// places, each read apart so a test can say it did not run empty:
//   a  the text of a JSX element, with its template parts
//   b  a string in the value of aria-label, title, alt, placeholder and so on
//   c  the title of `metadata` and `generateMetadata`
//   d  the arguments of toast.*
//   e  every string value of an object literal or array, whatever the key

export type Place = "a" | "b" | "c" | "d" | "e"

export interface Seen {
  file: string
  line: number
  text: string
  place: Place
}

const ATTRIBUTES = new Set([
  "aria-label",
  "aria-description",
  "title",
  "alt",
  "placeholder",
  "label",
])
/** Keys whose values show nothing. */
const QUIET_KEYS = new Set([
  "className",
  "href",
  "variant",
  "size",
  "type",
  "id",
  "key",
  "role",
])
/** Calls whose strings are class names. */
const CLASS_CALLS = new Set(["cva", "cn", "clsx"])
/** Tailwind's own words: tokens of lowercase, digits and `-:[]/.%()_!`, one with a `-`, `:` or `[`. */
const CLASSES = /^(?=.*[-:[])[a-z0-9\-:[\]/.%()_!#,=&>*+ ]+$/
const IDENTIFIER = /^[a-z][a-z0-9_-]*$/

/** Whether a string of an object or array counts as words (D31 e). */
export const looksLikeWords = (s: string) =>
  !IDENTIFIER.test(s) && !CLASSES.test(s) && (/\s/.test(s) || /^[A-Z]/.test(s))

export function shownStrings(path: string, text: string): Seen[] {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const out: Seen[] = []
  const add = (n: ts.Node, value: string, place: Place) => {
    if (!value.trim()) return
    // Class names in a table or a template are not words (a and e only).
    if ((place === "a" || place === "e") && CLASSES.test(value.trim())) return
    const line = source.getLineAndCharacterOfPosition(n.getStart(source)).line
    out.push({ file: path, line: line + 1, text: value, place })
  }

  /** The words in an expression: literals and template parts, not a key of a table. */
  const literals = (n: ts.Node, into: (n: ts.Node, v: string) => void) => {
    const go = (x: ts.Node) => {
      const p = x.parent
      if (p && ts.isElementAccessExpression(p) && p.argumentExpression === x)
        return
      // What is compared, or what chooses a branch, is not shown.
      if (p && ts.isConditionalExpression(p) && p.condition === x) return
      if (
        p &&
        ts.isBinaryExpression(p) &&
        [
          ts.SyntaxKind.EqualsEqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsEqualsToken,
          ts.SyntaxKind.EqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsToken,
        ].includes(p.operatorToken.kind)
      )
        return
      // A nested element is read on its own, and its attributes by (b).
      if (
        ts.isJsxAttribute(x) ||
        ts.isJsxElement(x) ||
        ts.isJsxSelfClosingElement(x) ||
        ts.isJsxFragment(x)
      )
        return
      if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x))
        into(x, x.text)
      else if (
        ts.isTemplateHead(x) ||
        ts.isTemplateMiddle(x) ||
        ts.isTemplateTail(x)
      )
        into(x, x.text)
      // A function's body shows what its own return does, read where it is.
      ts.forEachChild(x, go)
    }
    go(n)
  }

  const inClassCall = (n: ts.Node) => {
    for (let p = n.parent; p; p = p.parent)
      if (
        ts.isCallExpression(p) &&
        ts.isIdentifier(p.expression) &&
        CLASS_CALLS.has(p.expression.text)
      )
        return true
    return false
  }

  const nameOf = (n: ts.PropertyName) =>
    ts.isIdentifier(n) || ts.isStringLiteral(n) ? n.text : ""

  const visit = (n: ts.Node) => {
    const p = n.parent
    if (ts.isJsxText(n)) add(n, n.text, "a")
    // {"text"} or {cond ? "a" : "b"} as a child of an element.
    if (
      ts.isJsxExpression(n) &&
      p &&
      (ts.isJsxElement(p) || ts.isJsxFragment(p)) &&
      n.expression
    )
      literals(n.expression, (x, v) => add(x, v, "a"))
    if (ts.isJsxAttribute(n) && n.initializer) {
      const name = n.name.getText(source)
      if (ATTRIBUTES.has(name))
        literals(n.initializer, (x, v) => add(x, v, "b"))
    }
    if (
      (ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        n.name.text === "metadata" &&
        n.initializer) ||
      (ts.isFunctionDeclaration(n) &&
        n.name?.text === "generateMetadata" &&
        n.body)
    )
      literals(ts.isVariableDeclaration(n) ? n.initializer! : n.body!, (x, v) =>
        add(x, v, "c")
      )
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ts.isIdentifier(n.expression.expression) &&
      n.expression.expression.text === "toast"
    )
      for (const a of n.arguments) literals(a, (x, v) => add(x, v, "d"))
    if (ts.isPropertyAssignment(n) && !inClassCall(n)) {
      if (
        !QUIET_KEYS.has(nameOf(n.name)) &&
        !nameOf(n.name).startsWith("data-")
      )
        literals(n.initializer, (x, v) => {
          if (looksLikeWords(v)) add(x, v, "e")
        })
    }
    if (ts.isArrayLiteralExpression(n) && !inClassCall(n))
      for (const el of n.elements)
        literals(el, (x, v) => {
          if (looksLikeWords(v)) add(x, v, "e")
        })
    ts.forEachChild(n, visit)
  }
  visit(source)
  return out
}
