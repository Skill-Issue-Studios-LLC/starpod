import path from 'node:path';

import { calledName, staticTextOf } from './ast.js';

const SRC = 'packages/starpod/src';

const FEED = {
  owner: `${SRC}/lib/feed.ts`,
  use: `parseFeed() from ${SRC}/lib/feed.ts ('starpod/feed' outside the package)`
};
const RECORD = `episodeRecord() from ${SRC}/lib/episode-record.ts`;
const WORDS = {
  owner: `${SRC}/lib/episode-cues.ts`,
  use: `${RECORD} for an episode's words, or getEpisodeCues() from ${SRC}/lib/episode-cues.ts for its timed lines`
};
const LOAD_FILE = `loadFile() from ${SRC}/components/load-file.ts`;

const PARTS = [
  { module: 'fast-xml-parser', names: 'all', ...FEED },
  { module: 'rss-to-json', names: 'all', ...FEED },
  {
    module: `${SRC}/lib/transcript`,
    names: ['getRssTranscriptParagraphs', 'getRssTranscriptText'],
    ...WORDS
  },
  {
    module: `${SRC}/lib/cues`,
    names: ['getRssCues', 'parseMarkdownCues'],
    ...WORDS
  },
  { module: `${SRC}/lib/llms`, names: ['cleanTranscript'], ...WORDS },
  {
    module: `${SRC}/lib/episode-cues`,
    names: ['getEpisodeTranscript'],
    owner: `${SRC}/lib/episode-record.ts`,
    use: RECORD
  },
  {
    module: `${SRC}/lib/people`,
    names: ['creditsOf'],
    owner: `${SRC}/lib/episode-record.ts`,
    use: RECORD
  },
  {
    module: `${SRC}/components/load-file`,
    names: ['readFile'],
    owner: `${SRC}/components/media/cue-cache.ts`,
    use: LOAD_FILE
  }
];

const COLLECTION_READERS = ['getCollection', 'getEntry'];

const moduleIdOf = (source, filename) =>
  (source.startsWith('.')
    ? path.resolve(path.dirname(filename), source)
    : source.replace(/^starpod\/src\//, `/${SRC}/`)
  ).replace(/\.[jt]s$/, '');

const isModule = (resolved, module) =>
  resolved === module || resolved.endsWith(`/${module}`);

export default {
  meta: {
    type: 'problem',
    docs: {
      description:
        "Only a shared answer's owner may import the parts it is made of"
    },
    schema: [],
    messages: { owned: '{{ part }} belongs to {{ owner }}. Use {{ use }}.' }
  },
  create(context) {
    const filename = context.physicalFilename;
    const report = (node, part, { owner, use }) => {
      if (!filename.endsWith(`/${owner}`)) {
        context.report({
          node,
          messageId: 'owned',
          data: { part, owner, use }
        });
      }
    };

    const check = (node, source, names) => {
      if (typeof source !== 'string') {
        return;
      }
      const resolved = moduleIdOf(source, filename);
      for (const part of PARTS) {
        if (!isModule(resolved, part.module)) {
          continue;
        }
        if (part.names === 'all') {
          report(node, part.module, part);
          continue;
        }
        const taken = part.names.filter(
          (name) => names === 'all' || names.includes(name)
        );
        if (taken.length) {
          report(node, taken.map((name) => `${name}()`).join(' and '), part);
        }
      }
    };

    const nameOf = (id) => id.name ?? id.value;
    const checkSpecifiers = (node, kind, imported) => {
      if (node.source && node[kind] !== 'type') {
        const values = node.specifiers.filter((one) => one[kind] !== 'type');
        if (values.length || !node.specifiers.length) {
          const names = values.map(imported);
          check(node, node.source.value, names.includes('*') ? 'all' : names);
        }
      }
    };

    return {
      ImportDeclaration: (node) =>
        checkSpecifiers(node, 'importKind', (one) =>
          one.type === 'ImportNamespaceSpecifier'
            ? '*'
            : one.type === 'ImportDefaultSpecifier'
              ? 'default'
              : nameOf(one.imported)
        ),
      ExportNamedDeclaration: (node) =>
        checkSpecifiers(node, 'exportKind', (one) => nameOf(one.local)),
      ExportAllDeclaration: (node) => {
        if (node.exportKind !== 'type') {
          check(node, node.source.value, 'all');
        }
      },
      ImportExpression: (node) => check(node, node.source.value, 'all'),
      CallExpression(node) {
        const name = calledName(node);
        const [argument] = node.arguments;
        if (
          COLLECTION_READERS.includes(name) &&
          argument?.value === 'transcripts'
        ) {
          report(node, `${name}('transcripts')`, WORDS);
        } else if (name === 'fetch') {
          const url = staticTextOf(argument, context.sourceCode.getScope(node));
          if (/^\/api\/.*\.json(?=$|[?#])/.test(url)) {
            report(node, "Reading one of the site's JSON files", {
              owner: `${SRC}/components/load-file.ts`,
              use: LOAD_FILE
            });
          }
        }
      }
    };
  }
};
