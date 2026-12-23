/**
 * The text of `str` on one line, cut at the last word that fits in `length`
 * characters, with "..." after it when anything was cut.
 */
export function truncate(str: string, length: number) {
  const text = str
    .replace(/(<([^>]+)>)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= length) {
    return text;
  }
  const lastSpace = text.lastIndexOf(' ', length);
  const kept = text.slice(0, lastSpace > 0 ? lastSpace : length);
  return `${kept.replace(/[\s,;:.!?-]+$/, '')}...`;
}
