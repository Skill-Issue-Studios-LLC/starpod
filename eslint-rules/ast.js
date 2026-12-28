const GLOBAL_OBJECTS = ['globalThis', 'window', 'self'];

/** The function a call names: `fetch` for `window.fetch()` too. */
export function calledName({ callee }) {
  if (callee.type === 'Identifier') {
    return callee.name;
  }
  return callee.type === 'MemberExpression' &&
    GLOBAL_OBJECTS.includes(callee.object.name)
    ? callee.property.name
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

/** The literal text in a string, template or `const`, with a space for each
 * part that isn't. */
export function textOf(node, scope) {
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
