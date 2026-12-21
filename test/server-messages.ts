import ts from "typescript"

// Where a file reads `error` or `message` from something, or shows what a
// `catch` caught (v2.1 D30): the server's own messages stay English and are
// not shown, so no live file of app/ and components/ may show one.

export interface Read {
  file: string
  line: number
  how: string
  text: string
}

const NAMES = new Set(["error", "message"])

export function serverMessageReads(path: string, text: string): Read[] {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const out: Read[] = []
  const add = (n: ts.Node, how: string) =>
    out.push({
      file: path,
      line: source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1,
      how,
      text: n.getText(source).slice(0, 60),
    })

  /** A catch variable's uses that show it: anything but a rethrow or a log. */
  const catchUses = (name: string, block: ts.Node) => {
    const go = (n: ts.Node) => {
      if (ts.isIdentifier(n) && n.text === name) {
        const p = n.parent
        const quiet =
          p &&
          ts.isCallExpression(p) &&
          ((ts.isIdentifier(p.expression) &&
            p.expression.text === "unstable_rethrow") ||
            (ts.isPropertyAccessExpression(p.expression) &&
              ts.isIdentifier(p.expression.expression) &&
              p.expression.expression.text === "console"))
        const isDeclaration = ts.isVariableDeclaration(p)
        if (
          !quiet &&
          !isDeclaration &&
          !(p && ts.isPropertyAccessExpression(p) && p.name === n)
        )
          add(n, "a caught value that is shown")
      }
      ts.forEachChild(n, go)
    }
    go(block)
  }

  const visit = (n: ts.Node) => {
    if (
      ts.isPropertyAccessExpression(n) &&
      NAMES.has(n.name.text) &&
      // toast.error(...) shows what it is given: D31 reads its arguments.
      !(ts.isIdentifier(n.expression) && n.expression.text === "toast")
    )
      add(n, "a property access")
    if (
      ts.isElementAccessExpression(n) &&
      ts.isStringLiteral(n.argumentExpression) &&
      NAMES.has(n.argumentExpression.text)
    )
      add(n, "a bracket access")
    if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
      const key = n.propertyName ?? n.name
      if (
        (ts.isIdentifier(key) || ts.isStringLiteral(key)) &&
        NAMES.has(key.text)
      )
        add(n, "a destructuring")
    }
    if (ts.isShorthandPropertyAssignment(n) && NAMES.has(n.name.text))
      add(n, "a destructuring assignment")
    if (
      ts.isCatchClause(n) &&
      n.variableDeclaration &&
      ts.isIdentifier(n.variableDeclaration.name)
    )
      catchUses(n.variableDeclaration.name.text, n.block)
    ts.forEachChild(n, visit)
  }
  visit(source)
  return out
}
