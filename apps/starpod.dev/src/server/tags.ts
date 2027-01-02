/**
 * `text` as far as its last `>`, which is as far as a tag can reach. Search
 * this for `<[^>]*>`: past it, every `<` would have the search read to the
 * end for nothing, and a file of a few hundred kilobytes could take minutes.
 */
export const upToLastTag = (text: string) => text.slice(0, text.lastIndexOf('>') + 1);
