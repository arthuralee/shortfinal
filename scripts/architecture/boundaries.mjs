import ts from 'typescript';
import {
  ambientName,
  declarationOf,
  propertyAccess,
  stringPrefix,
  unwrap,
  visit,
} from './syntax.mjs';

export const providerRequest = 'src/server/providers/openai/request.ts';

const timers = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame']);
const nondeterministic = new Set([
  'Date.now',
  'Math.random',
  'performance.now',
  'performance.timeOrigin',
  'crypto.randomUUID',
  'crypto.getRandomValues',
  'process.hrtime',
  'process.hrtime.bigint',
  ...timers,
]);
const network = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'navigator.sendBeacon',
]);
const externalURL = /^(?:https?:)?\/\//i;
const paidHost =
  /(?:^|[./])(?:openai\.com|anthropic\.com|elevenlabs\.io|deepgram\.com)(?:[/:?#]|$)/i;
const paidSDK =
  /^(?:openai(?:\/|$)|@openai\/|@anthropic-ai\/|@elevenlabs\/|@deepgram\/|@ai-sdk\/)/;
const writeMethods = new Set([
  'copyWithin',
  'fill',
  'pop',
  'push',
  'reverse',
  'shift',
  'sort',
  'splice',
  'unshift',
  'set',
  'add',
  'delete',
  'clear',
]);
const writeFunctions = new Set([
  'Object.assign',
  'Object.defineProperty',
  'Object.defineProperties',
  'Object.setPrototypeOf',
  'Reflect.set',
  'Reflect.deleteProperty',
  'Reflect.defineProperty',
]);
const simulationMutators = new Set([
  'activate',
  'applyCommand',
  'execute',
  'issue',
  'transmit',
  'step',
  'advanceAircraft',
  'resolveMotionTransitions',
  'event',
  'appendShiftEvent',
]);
const simulationStateTypes = new Set(['Shift', 'Aircraft', 'Motion']);

export function isLegacy(path) {
  return path.startsWith('src/legacy/');
}

export function isSimulation(path) {
  return (
    path.startsWith('src/simulation/') || path === 'src/aircraft/performance.ts'
  );
}

export function isTest(path) {
  return /(^|\/)(?:__tests__|__fixtures__|tests|e2e)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(
    path,
  );
}

export function isProduction(path) {
  return path.startsWith('src/') && !isTest(path) && !isLegacy(path);
}

export function isPhysics(path) {
  return (
    path.startsWith('src/simulation/movement/') ||
    path === 'src/aircraft/performance.ts'
  );
}

export function simulationBoundary(path, specifier, typeOnly) {
  if (isLegacy(path)) return 'legacy code';
  if (
    /^src\/airports\/[^/]+\//.test(path) ||
    path === 'src/airports/catalog.ts' ||
    /^#content\/(?:airports|scenarios)$/.test(specifier) ||
    /^src\/content\/discovery\/(?:airports|scenarios)\.ts$/.test(path)
  ) {
    return 'airport packages and discovery';
  }
  if (/^src\/(?:render|ui|debug)\//.test(path) || path === 'src/main.ts')
    return 'render or UI';
  if (path === 'src/scenarios/missions.ts')
    return 'the global scenario registry';
  if (path.startsWith('src/session/')) return 'session orchestration';
  if (/^src\/server\//.test(path)) return 'server or provider code';
  if (
    !typeOnly &&
    /^src\/radio\/(?:capture\/|playback\/|scheduling\/)/.test(path)
  ) {
    return 'radio capture, scheduling, or playback';
  }
  if (
    !typeOnly &&
    !path.startsWith('src/') &&
    !path.startsWith('./') &&
    !path.startsWith('../')
  ) {
    return 'external code';
  }
}

export function visualDependency(path, specifier) {
  return (
    /^src\/(?:render\/|aircraft\/(?!performance\.ts$))/.test(path) ||
    path === 'src/content/discovery/aircraft.ts' ||
    specifier === '#content/aircraft' ||
    /\.(?:glb|gltf|obj|png|webp|svg)(?:\?|$)/i.test(specifier)
  );
}

export function isPaidSDK(specifier) {
  return paidSDK.test(specifier ?? '');
}

function isUIOrRadio(file) {
  return /^src\/(?:ui|radio|render)\//.test(file) || file === 'src/main.ts';
}

function ownershipChecks(checker, path) {
  const isSimulationState = (declaration) => {
    const source = declaration?.getSourceFile();
    return source && path(source.fileName) === 'src/simulation/types.ts';
  };
  function stateType(type, visited = new Set()) {
    if (visited.has(type)) return false;
    visited.add(type);
    const isState = (part) => stateType(part, visited);
    if (type.isUnionOrIntersection()) return type.types.some(isState);
    const symbol = type.getSymbol();
    if (
      simulationStateTypes.has(symbol?.name) &&
      symbol.declarations?.some(isSimulationState)
    )
      return true;
    return type.aliasTypeArguments?.some(isState) ?? false;
  }
  function isHostView(owner, key) {
    if (key !== 'view') return false;
    const symbol = checker.getPropertyOfType(
      checker.getTypeAtLocation(owner),
      key,
    );
    return symbol?.declarations?.some(
      (declaration) =>
        path(declaration.getSourceFile().fileName) ===
        'src/session/shift-host.ts',
    );
  }
  function stateReference(node, depth = 0) {
    node = unwrap(node);
    if (!node || depth > 12) return false;
    if (stateType(checker.getTypeAtLocation(node))) return true;
    const access = propertyAccess(checker, node);
    if (access)
      return isHostView(...access) || stateReference(access[0], depth + 1);
    if (!ts.isIdentifier(node)) return false;
    const decl = declarationOf(checker, node);
    if (decl && ts.isVariableDeclaration(decl))
      return stateReference(decl.initializer, depth + 1);
    if (
      decl &&
      ts.isBindingElement(decl) &&
      ts.isVariableDeclaration(decl.parent.parent)
    ) {
      return stateReference(decl.parent.parent.initializer, depth + 1);
    }
    return false;
  }
  function stateTarget(node) {
    node = unwrap(node);
    const access = propertyAccess(checker, node);
    if (access) return stateReference(access[0]);
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.some(
        (item) =>
          ts.isPropertyAssignment(item) && stateTarget(item.initializer),
      );
    }
    if (ts.isArrayLiteralExpression(node))
      return node.elements.some(stateTarget);
    return false;
  }
  function mutatingSimulationCall(node) {
    const declaration = checker.getResolvedSignature(node)?.declaration;
    if (
      !declaration ||
      !isSimulation(path(declaration.getSourceFile().fileName))
    )
      return false;
    return simulationMutators.has(
      declaration.name?.getText() ?? declaration.parent.name?.getText(),
    );
  }
  return { stateTarget, stateReference, mutatingSimulationCall };
}

export function inspectSource(program, checker, source, path, report) {
  const file = path(source.fileName);
  const checkOwnership = isUIOrRadio(file);
  const checkProvider = file !== providerRequest;
  const checkServerNetwork = checkProvider && file.startsWith('src/server/');
  const ownership = checkOwnership && ownershipChecks(checker, path);
  const nameOf = (node) => ambientName(program, checker, node);
  const simulationEffects = [];
  const effect = (node, detail) => simulationEffects.push({ node, detail });
  const mutation = (node) =>
    report(
      'error',
      'simulation-writes',
      node,
      'Route simulation mutations through the shift host.',
    );
  const providerNetwork = (node) =>
    report(
      'error',
      'provider-network',
      node,
      `Route external provider requests through ${providerRequest}.`,
    );

  visit(source, (node) => {
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      const name = nameOf(node);
      if (nondeterministic.has(name) || network.has(name)) effect(node, name);
    } else if (ts.isBindingElement(node)) {
      const name = ts.isIdentifier(node.name) ? nameOf(node.name) : undefined;
      if (nondeterministic.has(name) || network.has(name)) effect(node, name);
      if (checkServerNetwork && network.has(name)) providerNetwork(node);
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const name = nameOf(node.expression);
      const args = node.arguments ?? [];
      if (
        network.has(name) ||
        (timers.has(name) && ts.isIdentifier(node.expression)) ||
        (name === 'Date' && (!ts.isNewExpression(node) || !args.length))
      ) {
        effect(node, name);
      }
      const access = propertyAccess(checker, node.expression);
      if (
        access &&
        access[1] === 'glob' &&
        ts.isMetaProperty(unwrap(access[0]))
      ) {
        report(
          'error',
          'module-resolution',
          node,
          'Use explicit, statically resolvable module imports.',
        );
      }
      if (checkProvider && network.has(name)) {
        let destination = unwrap(args[0]);
        if (
          destination &&
          ts.isNewExpression(destination) &&
          ['Request', 'URL'].includes(nameOf(destination.expression))
        ) {
          destination = unwrap(destination.arguments?.[0]);
        }
        const url = stringPrefix(checker, destination);
        if (externalURL.test(url) || checkServerNetwork) providerNetwork(node);
      }
      if (
        checkOwnership &&
        ts.isCallExpression(node) &&
        (ownership.mutatingSimulationCall(node) ||
          (writeFunctions.has(name) && ownership.stateReference(args[0])) ||
          (access &&
            writeMethods.has(access[1]) &&
            ownership.stateReference(access[0])))
      )
        mutation(node);
    }
    if (
      checkProvider &&
      ts.isStringLiteralLike(node) &&
      paidHost.test(node.text) &&
      (externalURL.test(node.text) || /^[a-z\d.-]+$/i.test(node.text))
    ) {
      report(
        'error',
        'provider-network',
        node,
        `Keep paid provider endpoints in ${providerRequest}.`,
      );
    }
    if (checkOwnership) {
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
        ownership.stateTarget(node.left)
      )
        mutation(node);
      if (
        (ts.isPostfixUnaryExpression(node) ||
          ts.isPrefixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken ||
          node.operator === ts.SyntaxKind.MinusMinusToken) &&
        ownership.stateTarget(node.operand)
      )
        mutation(node);
      if (ts.isDeleteExpression(node) && ownership.stateTarget(node.expression))
        mutation(node);
    }
  });
  return simulationEffects;
}
