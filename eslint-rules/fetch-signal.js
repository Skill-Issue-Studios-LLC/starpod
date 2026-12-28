import { calledName, definitionOf } from './ast.js';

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

const givesSignal = (options) =>
  options?.type === 'ObjectExpression' &&
  options.properties.some(
    ({ type, key, value }) =>
      type === 'Property' &&
      (key.name ?? key.value) === 'signal' &&
      !isNothing(unwrap(value))
  );

/**
 * Whether a call passes a signal is all this can see. One that only cancels,
 * when the page is left say, still lets a request wait forever.
 */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Every fetch() names a signal in its options' },
    schema: [],
    messages: {
      missing:
        "No `signal` in this fetch's own options, so it can wait forever. Give it a deadline with AbortSignal.timeout(ms), or pass a signal that has one: a signal that only cancels does not."
    }
  },
  create: (context) => ({
    CallExpression(node) {
      if (
        calledName(node) === 'fetch' &&
        !definitionOf('fetch', context.sourceCode.getScope(node)) &&
        !givesSignal(unwrap(node.arguments[1]))
      ) {
        context.report({ node, messageId: 'missing' });
      }
    }
  })
};
