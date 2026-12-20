import ts from 'typescript';

export function visit(node, visitor) {
  visitor(node);
  ts.forEachChild(node, (child) => visit(child, visitor));
}

export function declarationOf(checker, node) {
  let symbol = checker.getSymbolAtLocation(node);
  if (symbol?.flags & ts.SymbolFlags.Alias)
    symbol = checker.getAliasedSymbol(symbol);
  return symbol?.valueDeclaration ?? symbol?.declarations?.[0];
}

export function unwrap(node) {
  while (
    node &&
    (ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node))
  )
    node = node.expression;
  return node;
}

export function constantString(checker, node, depth = 0) {
  node = unwrap(node);
  if (!node || depth > 12) return;
  const evaluate = (child) => constantString(checker, child, depth + 1);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isIdentifier(node)) {
    const decl = declarationOf(checker, node);
    if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      decl.parent.flags & ts.NodeFlags.Const
    )
      return evaluate(decl.initializer);
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = evaluate(node.left);
    const right = evaluate(node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
  if (ts.isTemplateExpression(node)) {
    let value = node.head.text;
    for (const span of node.templateSpans) {
      const part = evaluate(span.expression);
      if (part === undefined) return;
      value += part + span.literal.text;
    }
    return value;
  }
}

export function stringPrefix(checker, node, depth = 0) {
  node = unwrap(node);
  if (!node || depth > 12) return '';
  const full = constantString(checker, node);
  if (full !== undefined) return full;
  if (ts.isTemplateExpression(node)) return node.head.text;
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    return stringPrefix(checker, node.left, depth + 1);
  }
  if (ts.isIdentifier(node)) {
    const decl = declarationOf(checker, node);
    if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      decl.parent.flags & ts.NodeFlags.Const
    ) {
      return stringPrefix(checker, decl.initializer, depth + 1);
    }
  }
  return '';
}

export function propertyAccess(checker, node) {
  node = unwrap(node);
  if (!node) return;
  if (ts.isPropertyAccessExpression(node))
    return [node.expression, node.name.text];
  if (ts.isElementAccessExpression(node)) {
    return [node.expression, constantString(checker, node.argumentExpression)];
  }
}

export function ambientName(program, checker, node, depth = 0) {
  node = unwrap(node);
  if (!node || depth > 12) return;
  const nameOf = (child) => ambientName(program, checker, child, depth + 1);
  const access = propertyAccess(checker, node);
  if (access) {
    const [owner, property] = access;
    const base = nameOf(owner);
    if (base && property) {
      return ['globalThis', 'window', 'self'].includes(base)
        ? property
        : `${base}.${property}`;
    }
  }
  if (!ts.isIdentifier(node)) return;
  const decl = declarationOf(checker, node);
  if (!decl) return node.text;
  const source = decl.getSourceFile();
  if (
    source.isDeclarationFile &&
    (!ts.isExternalModule(source) ||
      program.isSourceFileDefaultLibrary(source) ||
      program.isSourceFileFromExternalLibrary(source))
  )
    return node.text;
  if (
    ts.isVariableDeclaration(decl) &&
    decl.parent.flags & ts.NodeFlags.Const
  ) {
    return nameOf(decl.initializer);
  }
  if (ts.isBindingElement(decl) && ts.isObjectBindingPattern(decl.parent)) {
    const source = decl.parent.parent;
    if (
      !ts.isVariableDeclaration(source) ||
      !(source.parent.flags & ts.NodeFlags.Const)
    )
      return;
    const base = nameOf(source.initializer);
    const propertyNode = decl.propertyName ?? decl.name;
    const property =
      ts.isIdentifier(propertyNode) || ts.isStringLiteralLike(propertyNode)
        ? propertyNode.text
        : ts.isComputedPropertyName(propertyNode)
          ? constantString(checker, propertyNode.expression)
          : undefined;
    if (base && property) {
      return ['globalThis', 'window', 'self'].includes(base)
        ? property
        : `${base}.${property}`;
    }
  }
}

function importIsTypeOnly(clause, verbatimModuleSyntax) {
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  // An inline type-only import still evaluates the module in verbatim mode.
  if (verbatimModuleSyntax) return false;
  const named = clause.namedBindings;
  return (
    !clause.name &&
    named &&
    ts.isNamedImports(named) &&
    named.elements.length > 0 &&
    named.elements.every((item) => item.isTypeOnly)
  );
}

export function dependencies(program, checker, source) {
  const imports = [];
  const { verbatimModuleSyntax } = program.getCompilerOptions();
  function add(node, argument, typeOnly = false) {
    imports.push({
      node,
      specifier: constantString(checker, argument),
      typeOnly,
    });
  }
  function isRequire(expression) {
    if (ambientName(program, checker, expression) === 'require') return true;
    const decl = declarationOf(checker, expression);
    if (!decl || !ts.isVariableDeclaration(decl)) return false;
    const init = unwrap(decl.initializer);
    if (!init || !ts.isCallExpression(init)) return false;
    const symbol = checker.getSymbolAtLocation(init.expression);
    const binding = symbol?.declarations?.[0];
    if (!binding || !ts.isImportSpecifier(binding)) return false;
    const moduleName = binding.parent.parent.parent.moduleSpecifier;
    return (
      (binding.propertyName ?? binding.name).text === 'createRequire' &&
      ts.isStringLiteral(moduleName) &&
      ['node:module', 'module'].includes(moduleName.text)
    );
  }
  visit(source, (node) => {
    if (ts.isImportDeclaration(node)) {
      add(
        node,
        node.moduleSpecifier,
        importIsTypeOnly(node.importClause, verbatimModuleSyntax),
      );
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const named = node.exportClause;
      const typeOnly =
        node.isTypeOnly ||
        (!verbatimModuleSyntax &&
          named &&
          ts.isNamedExports(named) &&
          named.elements.length > 0 &&
          named.elements.every((item) => item.isTypeOnly));
      add(node, node.moduleSpecifier, typeOnly);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument)
    ) {
      add(node, node.argument.literal, true);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node, node.moduleReference.expression, node.isTypeOnly);
    } else if (ts.isCallExpression(node)) {
      if (
        node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        isRequire(node.expression)
      ) {
        add(node, node.arguments[0]);
      }
    }
  });
  return imports;
}

const branches = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.CatchClause,
  ts.SyntaxKind.CaseClause,
]);
const shortCircuit = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

export function functionComplexity(source) {
  const functions = [];
  function count(node, current) {
    if (ts.isFunctionLike(node) && node.body) {
      const name =
        node.name?.getText(source) ??
        (ts.isVariableDeclaration(node.parent)
          ? node.parent.name.getText(source)
          : '<anonymous>');
      current = { node, name, decisions: 0 };
      functions.push(current);
    }
    if (
      current &&
      (branches.has(node.kind) ||
        (ts.isBinaryExpression(node) &&
          shortCircuit.has(node.operatorToken.kind)))
    ) {
      current.decisions++;
    }
    ts.forEachChild(node, (child) => count(child, current));
  }
  count(source);
  return functions;
}
