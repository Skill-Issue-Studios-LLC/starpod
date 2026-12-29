import { calledName, definitionOf, staticName } from './ast.js';

const TYPE_WRAPPERS = [
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression'
];

const unwrap = (node) =>
  TYPE_WRAPPERS.includes(node?.type) ? unwrap(node.expression) : node;

const isNothing = (node) =>
  (node.type === 'Literal' && node.value === null) ||
  (node.type === 'Identifier' && node.name === 'undefined');

const givesSignal = (options) => {
  if (options?.type !== 'ObjectExpression') {
    return false;
  }
  const last = options.properties.findLast(
    ({ type, key, computed }) =>
      type === 'SpreadElement' || staticName(key, computed) === 'signal'
  );
  return last?.type === 'Property' && !isNothing(unwrap(last.value));
};

export default {
  meta: {
    type: 'problem',
    docs: { description: 'Every fetch() names a signal in its options' },
    schema: [],
    messages: {
      missing:
        "No `signal` in this fetch's own options, or a spread after it can replace it, so it can wait forever. Give it a deadline with AbortSignal.timeout(ms), or pass a signal that has one: a signal that only cancels does not."
    }
  },
  create: (context) => ({
    CallExpression(node) {
      if (
        calledName(node) === 'fetch' &&
        !(
          node.callee.type === 'Identifier' &&
          definitionOf('fetch', context.sourceCode.getScope(node))
        ) &&
        !givesSignal(unwrap(node.arguments[1]))
      ) {
        context.report({ node, messageId: 'missing' });
      }
    }
  })
};
