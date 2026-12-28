import { isUnifiedProcessor, unified } from '@astrojs/markdown-remark';
import type { AstroConfig } from 'astro';

import rehypeTranscriptTimestamps from './lib/rehype-transcript-timestamps.mjs';

type Processor = AstroConfig['markdown']['processor'];

/** What the plugin below uses of a Sätteri plugin's context. */
type SatteriContext = {
  fileURL?: URL;
  source: string;
  replaceNode: (node: object, replacement: object) => void;
};

/** The rehype plugin as one of Sätteri's, whose tree is read-only: it changes a copy. */
export const satteriTranscriptTimestamps = {
  name: 'starpod-transcript-timestamps',
  after(root: object, context: SatteriContext) {
    // Most files have none. Markdown may escape or encode the colon.
    if (!/\d(?::|\\:|&[#\w]+;)\d{2}/.test(context.source)) {
      return;
    }
    const tree = structuredClone(root);
    rehypeTranscriptTimestamps()(tree, { path: context.fileURL?.pathname });
    context.replaceNode(root, tree);
  }
};

const isSatteri = (
  processor: Processor
): processor is Processor & { options: { hastPlugins: Array<unknown> } } =>
  processor.name === 'satteri';

/**
 * Makes bracketed timestamps in markdown transcripts clickable for seeking.
 * The site's own processor is kept, with its plugins and options, and gains
 * the plugin: Astro's default, Sätteri, renders long transcripts about ten
 * times as fast as unified. One that is neither is swapped for unified.
 */
export function withTranscriptTimestamps(processor: Processor): Processor {
  if (isSatteri(processor)) {
    add(processor.options.hastPlugins, satteriTranscriptTimestamps);
    return processor;
  }
  const target = isUnifiedProcessor(processor) ? processor : unified();
  add(target.options.rehypePlugins, rehypeTranscriptTimestamps);
  return target;
}

function add(plugins: Array<unknown>, plugin: unknown) {
  if (!plugins.includes(plugin)) {
    plugins.push(plugin);
  }
}
