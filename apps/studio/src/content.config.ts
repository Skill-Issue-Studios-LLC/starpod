import { glob } from 'astro/loaders';
import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';

// The public guides. Each file is a page at /guides/<name>, a markdown copy
// at /guides/<name>.html.md, and a line in the sitemap and llms.txt.
const guides = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/guides' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    published: z.coerce.date(),
    updated: z.coerce.date().optional(),
    order: z.number()
  })
});

export const collections = { guides };
