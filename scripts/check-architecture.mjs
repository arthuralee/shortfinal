import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import {
  dependencies,
  functionComplexity,
  visit,
} from './architecture/syntax.mjs';
import {
  inspectSource,
  isLegacy,
  isPaidSDK,
  isPhysics,
  isProduction,
  isSimulation,
  isTest,
  providerRequest,
  simulationBoundary,
  visualDependency,
} from './architecture/boundaries.mjs';

const rootDirectory = fileURLToPath(new URL('../', import.meta.url));
const baseline = JSON.parse(
  readFileSync(new URL('./architecture-baseline.json', import.meta.url)),
);
const maxDecisions = 20;
const maxLines = 500;
const runwayLiteral = /^(?:0?[1-9]|[12]\d|3[0-6])(?:[LCR])?$/;

function loadProject(root) {
  const project = resolve(root, 'tsconfig.json');
  const config = ts.readConfigFile(project, ts.sys.readFile);
  if (config.error)
    throw new Error(
      ts.flattenDiagnosticMessageText(config.error.messageText, '\n'),
    );
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    root,
    { strict: true, allowJs: true },
    project,
  );
  if (parsed.errors.length) {
    throw new Error(
      parsed.errors
        .map((error) =>
          ts.flattenDiagnosticMessageText(error.messageText, '\n'),
        )
        .join('\n'),
    );
  }
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const cache = ts.createModuleResolutionCache(
    root,
    (file) => file,
    parsed.options,
  );
  const resolveModule = (specifier, source) =>
    ts.resolveModuleName(
      specifier,
      source.fileName,
      parsed.options,
      ts.sys,
      cache,
    ).resolvedModule;
  return { program, resolveModule };
}

function location(path, node) {
  const source = node.getSourceFile();
  const { line, character } = source.getLineAndCharacterOfPosition(
    node.getStart(),
  );
  return { file: path(source.fileName), line: line + 1, column: character + 1 };
}

function airportNames(sources, path) {
  const identities = new Set();
  for (const source of sources) {
    if (!/^src\/airports\/[^/]+\/airport\.ts$/.test(path(source.fileName)))
      continue;
    visit(source, (node) => {
      if (
        ts.isPropertyAssignment(node) &&
        /^(?:code|name|city)$/.test(node.name.getText()) &&
        ts.isStringLiteralLike(node.initializer)
      ) {
        const name = node.initializer.text.toLowerCase();
        identities.add(name);
        if (node.name.getText() === 'code' && name.length === 3)
          identities.add('k' + name);
      }
    });
  }
  return identities;
}

function airportLiterals(source, identities) {
  const literals = new Map();
  visit(source, (node) => {
    if (
      !ts.isStringLiteralLike(node) ||
      ts.isImportDeclaration(node.parent) ||
      ts.isExportDeclaration(node.parent)
    )
      return;
    const runway =
      runwayLiteral.test(node.text) &&
      (/[LCR]$/.test(node.text) ||
        /\b(?:runway\w*|rwy\w*)\b/i.test(node.parent.getText(source)));
    if (!identities.has(node.text.toLowerCase()) && !runway) return;
    const nodes = literals.get(node.text) ?? [];
    nodes.push(node);
    literals.set(node.text, nodes);
  });
  return literals;
}

function typeSuppressions(source, path, messages) {
  const suppressions = (source.commentDirectives ?? []).map(
    ({ range }) => range.pos,
  );
  if (source.checkJsDirective?.enabled === false)
    suppressions.push(source.checkJsDirective.pos);
  for (const position of suppressions) {
    const { line, character } = source.getLineAndCharacterOfPosition(position);
    messages.push({
      severity: 'error',
      rule: 'strict-types',
      file: path(source.fileName),
      line: line + 1,
      column: character + 1,
      detail: 'Keep production type errors visible to the compiler.',
    });
  }
}

export function checkArchitecture(root = rootDirectory, limits = baseline) {
  const path = (file) => relative(root, file).split(sep).join('/');
  const { program, resolveModule } = loadProject(root);
  const checker = program.getTypeChecker();
  const messages = [];
  const report = (severity, rule, node, detail) => {
    messages.push({ severity, rule, ...location(path, node), detail });
  };
  const sources = program
    .getSourceFiles()
    .filter(
      (source) =>
        !program.isSourceFileDefaultLibrary(source) &&
        !program.isSourceFileFromExternalLibrary(source),
    );
  const production = sources.filter(
    (source) =>
      source.scriptKind !== ts.ScriptKind.JSON &&
      isProduction(path(source.fileName)),
  );
  const identities = airportNames(production, path);
  const graph = new Map();
  const sourceFiles = new Map();
  const effects = new Map();
  const current = { strict: {}, decisions: {}, lines: {}, airportLiterals: {} };

  for (const source of sources) {
    const file = path(source.fileName);
    if (isTest(file) || source.scriptKind === ts.ScriptKind.JSON) continue;
    const edges = dependencies(program, checker, source).map((edge) => {
      const resolved = edge.specifier && resolveModule(edge.specifier, source);
      return {
        ...edge,
        target: (resolved && path(resolved.resolvedFileName)) || edge.specifier,
      };
    });
    graph.set(file, edges);
    sourceFiles.set(file, source);
  }

  const reached = new Set();
  function inspectModule(file) {
    if (reached.has(file) || !sourceFiles.has(file)) return;
    reached.add(file);
    effects.set(
      file,
      inspectSource(program, checker, sourceFiles.get(file), path, report),
    );
    for (const edge of graph.get(file)) {
      if (!edge.specifier && file !== 'src/content/discovery/load.ts') {
        report(
          'error',
          'module-resolution',
          edge.node,
          'Use a statically resolvable module specifier.',
        );
      }
      if (!edge.target) continue;
      if (
        isLegacy(edge.target) ||
        isTest(edge.target) ||
        (edge.target.startsWith('src/certification/') &&
          !file.startsWith('src/certification/'))
      ) {
        report(
          'error',
          'production-dependency',
          edge.node,
          `Production cannot depend on ${edge.target}.`,
        );
        continue;
      }
      if (
        !edge.typeOnly &&
        isPaidSDK(edge.specifier) &&
        file !== providerRequest
      ) {
        report(
          'error',
          'provider-network',
          edge.node,
          `Keep paid provider SDK calls in ${providerRequest}.`,
        );
      }
      inspectModule(edge.target);
    }
  }
  for (const source of production) {
    inspectModule(path(source.fileName));
  }

  for (const source of production) {
    const file = path(source.fileName);
    typeSuppressions(source, path, messages);
    const decisions = Object.create(null);
    for (const { node, name, decisions: count } of functionComplexity(source)) {
      if (count > maxDecisions)
        decisions[name] = Math.max(decisions[name] ?? 0, count);
      const saved = limits.decisions?.[file];
      const limit =
        saved && Object.hasOwn(saved, name) ? saved[name] : maxDecisions;
      if (count > limit)
        report(
          'warning',
          'complexity',
          node,
          `${name} has ${count} decisions (previous limit ${limit}).`,
        );
    }
    if (Object.keys(decisions).length) current.decisions[file] = decisions;
    const lines = source.getLineStarts().length;
    if (lines > maxLines) current.lines[file] = lines;
    if (lines > (limits.lines?.[file] ?? maxLines))
      report(
        'warning',
        'complexity',
        source,
        `Module has ${lines} lines (previous limit ${limits.lines?.[file] ?? maxLines}).`,
      );
    if (
      !/^src\/(?:airports\/[^/]+\/|certification\/fixtures\/|debug\/|content\/discovery\/)/.test(
        file,
      )
    ) {
      const literals = Object.create(null);
      for (const [value, occurrences] of airportLiterals(source, identities)) {
        literals[value] = occurrences.length;
        report(
          'error',
          'airport-literal',
          occurrences[0],
          `Derive ${JSON.stringify(value)} from airport or scenario data.`,
        );
      }
      if (Object.keys(literals).length)
        current.airportLiterals[file] = literals;
    }
  }

  const findings = new Set();
  for (const source of production) {
    const start = path(source.fileName);
    if (!isSimulation(start)) continue;
    const visited = new Set();
    const physics = isPhysics(start);
    function walk(file, chain) {
      if (visited.has(file)) return;
      visited.add(file);
      for (const { node, detail } of effects.get(file) ?? []) {
        const key = `${file}:${node.getStart()}`;
        if (findings.has(key)) continue;
        findings.add(key);
        const via =
          chain.length > 1 ? ` Reached through ${chain.join(' -> ')}.` : '';
        report(
          'error',
          'simulation-effects',
          node,
          `Inject inputs in place of ambient ${detail}.${via}`,
        );
      }
      for (const { node, specifier, target, typeOnly } of graph.get(file) ??
        []) {
        if (!target) continue;
        const boundary = simulationBoundary(target, specifier, typeOnly);
        const rule =
          physics && visualDependency(target, specifier)
            ? 'aircraft-physics'
            : boundary && 'simulation-dependency';
        if (rule) {
          const key = `${rule}:${file}:${node.getStart()}`;
          if (findings.has(key)) continue;
          findings.add(key);
          const description =
            rule === 'aircraft-physics'
              ? 'visual assets or catalogs'
              : boundary;
          report(
            'error',
            rule,
            node,
            `Simulation cannot depend on ${description}. ${[...chain, target].join(' -> ')}.`,
          );
        } else if (!typeOnly && graph.has(target)) {
          walk(target, [...chain, target]);
        }
      }
    }
    walk(start, [start]);
  }

  for (const source of production) {
    const file = path(source.fileName);
    if (isLegacy(file))
      report(
        'error',
        'retired-code',
        source,
        'Port regressions to current fixtures and remove the retired implementation.',
      );
    const diagnostics = program.getSemanticDiagnostics(source);
    if (diagnostics.length) current.strict[file] = diagnostics.length;
    const allowed = limits.strict?.[file] ?? 0;
    if (diagnostics.length > allowed) {
      const first = diagnostics[0];
      const { line, character } = source.getLineAndCharacterOfPosition(
        first.start ?? 0,
      );
      messages.push({
        severity: 'error',
        rule: 'strict-types',
        file,
        line: line + 1,
        column: character + 1,
        detail: `${diagnostics.length} TypeScript strict diagnostics (limit ${allowed}). ${ts.flattenDiagnosticMessageText(first.messageText, ' ')}`,
      });
    }
  }
  for (const [category, values] of Object.entries(limits)) {
    for (const [file, saved] of Object.entries(values)) {
      const actual = current[category]?.[file];
      const tighter =
        typeof saved === 'number'
          ? (actual ?? 0) < saved
          : Object.entries(saved).some(
              ([name, count]) => (actual?.[name] ?? 0) < count,
            );
      if (tighter)
        messages.push({
          severity: 'error',
          rule: 'stale-baseline',
          file,
          line: 1,
          column: 1,
          detail:
            'Reduce the ' +
            category +
            ' allowance to ' +
            JSON.stringify(actual ?? null) +
            ' or remove the entry.',
        });
    }
  }
  messages.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.column - b.column ||
      a.rule.localeCompare(b.rule),
  );
  return { messages, current };
}

function main() {
  const { messages } = checkArchitecture();
  for (const message of messages) {
    const { severity, rule, file, line, column, detail } = message;
    console[severity === 'error' ? 'error' : 'warn'](
      `${file}:${line}:${column} ${severity} [${rule}] ${detail}`,
    );
  }
  const errors = messages.filter(({ severity }) => severity === 'error').length;
  const warnings = messages.length - errors;
  if (errors) process.exitCode = 1;
  console.log(`Architecture check: ${errors} errors, ${warnings} warnings.`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main();
