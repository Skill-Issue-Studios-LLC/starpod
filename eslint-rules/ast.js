const GLOBAL_OBJECTS = ['globalThis', 'window', 'self'];

export const staticName = (key, computed) =>
  computed ? literalText(key) : (key.name ?? key.value);

export function calledName({ callee }) {
  if (callee.type === 'Identifier') {
    return callee.name;
  }
  return callee.type === 'MemberExpression' &&
    GLOBAL_OBJECTS.includes(callee.object.name)
    ? staticName(callee.property, callee.computed)
    : undefined;
}

export function definitionOf(name, scope) {
  for (let at = scope; at; at = at.upper) {
    const variable = at.set.get(name);
    if (variable) {
      return variable.defs[0];
    }
  }
}

export function staticTextOf(node, scope) {
  if (node?.type === 'Identifier') {
    const definition = definitionOf(node.name, scope);
    return definition?.parent?.kind === 'const'
      ? literalText(definition.node.init)
      : '';
  }
  return literalText(node);
}

const literalText = (node) =>
  node?.type === 'TemplateLiteral'
    ? node.quasis.map((quasi) => quasi.value.cooked).join(' ')
    : String(node?.value ?? '');
