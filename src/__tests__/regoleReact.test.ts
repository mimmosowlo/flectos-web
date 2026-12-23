import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * Guardiano statico (AST TypeScript) contro i crash bloccanti di React:
 *  1. Error #310 / #300 — Rules of Hooks: nessun hook (`use*`) chiamato dopo un
 *     `return` anticipato, dentro `if`/`else`/`switch`/cicli/`try`/ternari,
 *     short-circuit (`&&`/`||`/`??`) o callback annidate.
 *  2. Error #185 — Loop infinito di render: nessun selettore Zustand che allochi
 *     oggetti/array freschi (`{}`, `[]`, `.filter()`, `.map()`, `?? []`) a ogni
 *     render.
 *
 * Il progetto non usa ESLint: questo test copre la stessa superficie in ~150ms
 * usando il compilatore TypeScript già presente nelle devDependencies.
 */

const SRC_ROOT = path.resolve(__dirname, '..')
const HOOK_RE = /^use([A-Z0-9].*)?$/

interface Violation {
  file: string
  line: number
  detail: string
}

function isHookCall(node: ts.Node): string | null {
  if (!ts.isCallExpression(node)) return null
  const expr = node.expression
  if (ts.isIdentifier(expr) && HOOK_RE.test(expr.text)) return expr.text
  if (
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'React' &&
    HOOK_RE.test(expr.name.text)
  ) {
    return expr.name.text
  }
  return null
}

function isComponentOrHookName(name: string | null | undefined): boolean {
  if (!name) return false
  return /^[A-Z]/.test(name) || HOOK_RE.test(name)
}

function walkSourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      out.push(...walkSourceFiles(full))
    } else if (
      entry.isFile() &&
      /\.(tsx|ts)$/.test(entry.name) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
    ) {
      out.push(full)
    }
  }
  return out
}

function scanFile(filePath: string): { hooks: Violation[]; selectors: Violation[] } {
  const src = fs.readFileSync(filePath, 'utf8')
  const sf = ts.createSourceFile(
    filePath,
    src,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const rel = path.relative(SRC_ROOT, filePath)
  const hooks: Violation[] = []
  const selectors: Violation[] = []

  function auditFunctionBody(fnName: string, body: ts.Block) {
    let sawReturn = false
    let firstReturnLine = -1

    function scanExprForHooks(node: ts.Node, reason: string) {
      const hook = isHookCall(node)
      if (hook) {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        hooks.push({ file: rel, line: pos.line + 1, detail: `${fnName}: ${hook}() ${reason}` })
        return
      }
      if (ts.isFunctionLike(node)) {
        const nestedName = node.name && ts.isIdentifier(node.name) ? node.name.text : null
        if (nestedName && isComponentOrHookName(nestedName)) return
        ts.forEachChild(node, (ch) => scanExprForHooks(ch, 'dentro callback/funzione annidata'))
        return
      }
      ts.forEachChild(node, (ch) => scanExprForHooks(ch, reason))
    }

    function branchHasReturn(node: ts.Node): boolean {
      let found = false
      const check = (n: ts.Node) => {
        if (found || ts.isFunctionLike(n)) return
        if (ts.isReturnStatement(n) || ts.isThrowStatement(n)) {
          found = true
          return
        }
        ts.forEachChild(n, check)
      }
      check(node)
      return found
    }

    function scanConditionalNode(node: ts.Node, reason: string) {
      if (ts.isFunctionLike(node)) {
        const nestedName = node.name && ts.isIdentifier(node.name) ? node.name.text : null
        if (nestedName && isComponentOrHookName(nestedName)) return
        ts.forEachChild(node, (ch) => scanExprForHooks(ch, reason))
        return
      }
      const hook = isHookCall(node)
      if (hook) {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        hooks.push({ file: rel, line: pos.line + 1, detail: `${fnName}: ${hook}() ${reason}` })
        return
      }
      ts.forEachChild(node, (ch) => scanConditionalNode(ch, reason))
    }

    function walkTopLevelExpr(node: ts.Node, activeViolation: string | null) {
      if (activeViolation) {
        scanExprForHooks(node, activeViolation)
        return
      }
      if (ts.isConditionalExpression(node)) {
        walkTopLevelExpr(node.condition, null)
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        scanExprForHooks(node.whenTrue, `dentro ternario (riga ${line})`)
        scanExprForHooks(node.whenFalse, `dentro ternario (riga ${line})`)
        return
      }
      if (
        ts.isBinaryExpression(node) &&
        (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
      ) {
        walkTopLevelExpr(node.left, null)
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        scanExprForHooks(node.right, `dentro short-circuit (riga ${line})`)
        return
      }
      if (ts.isFunctionLike(node)) {
        const nestedName = node.name && ts.isIdentifier(node.name) ? node.name.text : null
        if (nestedName && isComponentOrHookName(nestedName)) return
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        ts.forEachChild(node, (ch) => scanExprForHooks(ch, `dentro callback annidata (riga ${line})`))
        return
      }
      ts.forEachChild(node, (ch) => walkTopLevelExpr(ch, null))
    }

    for (const stmt of body.statements) {
      if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) continue
      if (ts.isReturnStatement(stmt)) {
        if (stmt.expression) {
          walkTopLevelExpr(stmt.expression, sawReturn ? `dopo return anticipato (riga ${firstReturnLine})` : null)
        }
        if (!sawReturn) {
          sawReturn = true
          firstReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1
        }
        continue
      }
      if (ts.isIfStatement(stmt)) {
        walkTopLevelExpr(stmt.expression, sawReturn ? `dopo return anticipato (riga ${firstReturnLine})` : null)
        const thenLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1
        scanConditionalNode(stmt.thenStatement, `dentro if (riga ${thenLine})`)
        if (stmt.elseStatement) scanConditionalNode(stmt.elseStatement, `dentro else (riga ${thenLine})`)
        if (!sawReturn && (branchHasReturn(stmt.thenStatement) || (stmt.elseStatement && branchHasReturn(stmt.elseStatement)))) {
          sawReturn = true
          firstReturnLine = thenLine
        }
        continue
      }
      if (
        ts.isForStatement(stmt) ||
        ts.isForInStatement(stmt) ||
        ts.isForOfStatement(stmt) ||
        ts.isWhileStatement(stmt) ||
        ts.isDoStatement(stmt) ||
        ts.isSwitchStatement(stmt)
      ) {
        const line = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1
        scanConditionalNode(stmt, `dentro ciclo/switch (riga ${line})`)
        continue
      }
      if (ts.isTryStatement(stmt)) {
        const line = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1
        scanConditionalNode(stmt, `dentro try/catch (riga ${line})`)
        continue
      }
      walkTopLevelExpr(stmt, sawReturn ? `dopo return anticipato (riga ${firstReturnLine})` : null)
    }
  }

  function auditSelectors(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^use[A-Z].*Store$/.test(node.expression.text)) {
      const arg = node.arguments[0]
      if (arg && ts.isArrowFunction(arg)) {
        const expr = ts.isParenthesizedExpression(arg.body) ? arg.body.expression : arg.body
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        if (ts.isObjectLiteralExpression(expr) || ts.isArrayLiteralExpression(expr)) {
          selectors.push({ file: rel, line, detail: `${node.expression.text} alloca oggetto/array nel selettore` })
        } else if (
          ts.isBinaryExpression(expr) &&
          (expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
            expr.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
          (ts.isArrayLiteralExpression(expr.right) || ts.isObjectLiteralExpression(expr.right))
        ) {
          selectors.push({ file: rel, line, detail: `${node.expression.text} usa fallback [] / {} fresco nel selettore` })
        } else if (
          ts.isCallExpression(expr) &&
          ts.isPropertyAccessExpression(expr.expression) &&
          ['filter', 'map', 'slice', 'concat'].includes(expr.expression.name.text)
        ) {
          selectors.push({ file: rel, line, detail: `${node.expression.text} chiama .${expr.expression.name.text}() nel selettore` })
        }
      }
    }
    ts.forEachChild(node, auditSelectors)
  }

  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.body) {
      const name = node.name ? node.name.text : 'default'
      if (isComponentOrHookName(name) || !node.name) {
        auditFunctionBody(name, node.body)
      }
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      isComponentOrHookName(node.name.text)
    ) {
      let init: ts.Expression = node.initializer
      while (ts.isCallExpression(init) && init.arguments.length > 0 && ts.isFunctionLike(init.arguments[0])) {
        init = init.arguments[0]
      }
      if (ts.isFunctionLike(init) && init.body && ts.isBlock(init.body)) {
        auditFunctionBody(node.name.text, init.body)
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  auditSelectors(sf)
  return { hooks, selectors }
}

describe('Guardiano regole React (Error #310 / #185)', () => {
  const files = walkSourceFiles(SRC_ROOT)

  it('nessun componente o hook chiama hook condizionali o dopo un return anticipato', () => {
    const violations = files.flatMap((f) => scanFile(f).hooks)
    expect(violations).toEqual([])
  })

  it('nessun selettore Zustand alloca nuovi oggetti o array a ogni render', () => {
    const violations = files.flatMap((f) => scanFile(f).selectors)
    expect(violations).toEqual([])
  })
})
