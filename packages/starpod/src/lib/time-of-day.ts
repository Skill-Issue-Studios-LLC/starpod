/**
 * Fails a pattern for a timestamp where what follows makes it a time of day
 * (`10:30 am`), but not a word (`12:34 Am I late?`), so never use it with the
 * `i` flag.
 */
export const NOT_TIME_OF_DAY = String.raw`(?!\s*(?:[ap]\.?m|[AP]\.?M)\b)`;
